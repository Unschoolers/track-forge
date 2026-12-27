import { randomUUID } from 'node:crypto'
import { requireCupStart } from './cupAttemptLimits.js'
import { grantWeeklyCupXp } from './weeklyCupXp.js'
import { advanceRehearsalCup } from '../progression/progress.js'
import { changeRehearsal, readRehearsal, type RehearsalRun } from '../progression/rehearsalStore.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { createRaceProofSession, decodeRaceProof, physicsVersion, raceProofHash } from '../verification/replayVerification.js'
import { raceVerifier } from '../verification/raceVerifier.js'
import { validatedReplayResult } from '../verification/verifiedReplayResult.js'
import { digest } from '../tracks/trackBackup.js'
import { cupAttemptTuning, requireSameAttemptTuning, frozenCupAttemptRound, cupRoundAuthorization, type CupAttempt } from './cupAttempt.js'
import { cupConflict, issueRehearsalCupRound, recordRehearsalCupRound, rehearsalCupView, rehearsalStartsUsed, type RehearsalCupAttempt } from './rehearsalCupAttempt.js'
import { rehearsalCupCourses, rehearsalCupSelection } from './rehearsalCupSelection.js'
import type { CupAttemptCommand } from './cupAttemptCommand.js'
import { verifiedCupRoundTimeMs } from './cupVerifiedScore.js'

interface RunRef { readonly userId: string; readonly runId: string }

function rowFor(run: RehearsalRun, command: CupAttemptCommand): RehearsalCupAttempt | undefined {
  const row = run.cupAttempts?.[command.week]
  if (row && (row.attempt.userId !== run.userId || row.attempt.week !== command.week ||
      row.attempt.revision !== command.revision)) return cupConflict('Rehearsal Cup revision changed.')
  return row
}

function saveRow(run: RehearsalRun, week: number, row: RehearsalCupAttempt): RehearsalRun {
  return { ...run, cupAttempts: { ...run.cupAttempts, [week]: row } }
}

function newRow(attempt: CupAttempt): RehearsalCupAttempt {
  return { attempt, rounds: [], startsUsed: 1, issuedCount: 0, restartsUsed: 0 }
}

async function newAttempt(config: ApiConfig, ref: RunRef, command: CupAttemptCommand, run: RehearsalRun): Promise<CupAttempt> {
  const selection = await rehearsalCupSelection(config, command.week, command.revision)
  const [courses, version] = await Promise.all([rehearsalCupCourses(config, selection), physicsVersion()])
  const now = Date.now()
  if (now >= run.expiresAt) return cupConflict('Rehearsal has ended.')
  const playerTuning = cupAttemptTuning(selection.snapshot, 'playerTuning' in command ? command.playerTuning : undefined)
  return { id: randomUUID(), userId: ref.userId, week: command.week, revision: selection.revision,
    physicsVersion: version, car: selection.snapshot.car, issuedAt: now, endsAt: run.expiresAt,
    ...(playerTuning ? { playerTuning } : {}),
    rounds: courses.map((course, index) => frozenCupAttemptRound(course, selection.snapshot, index)) }
}

async function issue(config: ApiConfig, ref: RunRef, command: CupAttemptCommand, replaceId?: string) {
  const initial = await readRehearsal(config, ref.userId, ref.runId, Date.now())
  const row = rowFor(initial, command) ?? newRow(await newAttempt(config, ref, command, initial))
  const requested = 'playerTuning' in command ? command.playerTuning : undefined
  requireSameAttemptTuning(row.attempt, requested)
  if (row.abandoned || row.rounds.length === row.attempt.rounds.length) return initial
  const now = Date.now()
  const version = await physicsVersion()
  const authorization = cupRoundAuthorization(row.attempt, { userId: ref.userId, roundIndex: row.rounds.length,
    activeWeek: command.week, activeRevision: command.revision, physicsVersion: version, now })
  const session = await createRaceProofSession(ref.userId, authorization.trackId, authorization.revision, authorization.race, now)
  return changeRehearsal(config, ref.userId, ref.runId, current => {
    const currentRow = rowFor(current, command) ?? row
    requireSameAttemptTuning(currentRow.attempt, requested)
    if (currentRow.attempt.id !== row.attempt.id && currentRow.rounds.length !== row.rounds.length)
      return cupConflict('Rehearsal Cup changed.')
    if (currentRow.attempt.id !== row.attempt.id) {
      if (currentRow.session && replaceId === undefined && now < currentRow.session.expiresAt) return current
      return cupConflict('Rehearsal Cup changed.')
    }
    return saveRow(current, command.week, issueRehearsalCupRound(currentRow, session, now, replaceId))
  }, now)
}

function fingerprint(sessionId: string, raw: string): string {
  return digest(JSON.stringify(decodeRaceProof(sessionId, raw).controls))
}

async function submit(config: ApiConfig, ref: RunRef, command: Extract<CupAttemptCommand, { action: 'submit' }>) {
  const receivedAt = Date.now()
  const run = await readRehearsal(config, ref.userId, ref.runId, receivedAt)
  const row = rowFor(run, command)
  if (!row) return cupConflict('Start a rehearsal Cup first.')
  const hash = fingerprint(command.sessionId, command.raw)
  const previous = row.rounds.find(round => round.sessionId === command.sessionId)
  if (previous) {
    if (previous.fingerprint !== hash) return cupConflict('Cup proof changed.')
    return { run, submission: { sessionId: command.sessionId, status: 'verified', timeMs: verifiedCupRoundTimeMs(previous.timeMicros) } }
  }
  const session = row.session
  if (!session || session.sessionId !== command.sessionId || row.abandoned ||
      receivedAt < session.issuedAt || receivedAt >= session.expiresAt || receivedAt >= row.attempt.endsAt ||
      session.setup.cup?.attemptId !== row.attempt.id || session.setup.cup.roundIndex !== row.rounds.length)
    return cupConflict('Rehearsal Cup session expired or changed.')
  const round = row.attempt.rounds[row.rounds.length]
  if (!round) return cupConflict('Rehearsal Cup is complete.')
  const course = (await rehearsalCupCourses(config, await rehearsalCupSelection(config, command.week, command.revision)))
    .find(candidate => candidate.trackId === round.courseId)
  if (!course || course.contentDigest !== round.contentDigest) return cupConflict('Rehearsal Cup course changed.')
  const input = { session, userId: ref.userId, content: course.content, raw: command.raw, receivedAt }
  const verified = validatedReplayResult(await raceVerifier.verify(input), input)
  if (verified.proofHash !== raceProofHash(session, decodeRaceProof(session.sessionId, command.raw).controls))
    throw new Error('Rehearsal Cup proof identity changed.')
  const updated = await changeRehearsal(config, ref.userId, ref.runId, current => {
    const active = rowFor(current, command)
    if (!active) return cupConflict('Rehearsal Cup changed.')
    const next = recordRehearsalCupRound(active, { sessionId: session.sessionId, fingerprint: hash, timeMicros: verified.timeMicros }, Date.now())
    if (next === active) return current
    const saved = saveRow(current, command.week, next)
    return next.rounds.length === next.attempt.rounds.length
      ? { ...saved, progress: advanceRehearsalCup(grantWeeklyCupXp(saved.progress, command.week), command.week) } : saved
  }, Date.now())
  return { run: updated, submission: { sessionId: session.sessionId, status: 'verified', timeMs: verifiedCupRoundTimeMs(verified.timeMicros) } }
}

async function restart(config: ApiConfig, ref: RunRef, command: Extract<CupAttemptCommand, { action: 'restart' | 'abandon' }>) {
  const now = Date.now()
  const run = await readRehearsal(config, ref.userId, ref.runId, now)
  const row = rowFor(run, command)
  if (!row) return cupConflict('Start a rehearsal Cup first.')
  if (row.previousAttemptId === command.attemptId) {
    requireSameAttemptTuning(row.attempt, command.action === 'restart' ? command.playerTuning : undefined)
    return run
  }
  if (row.attempt.id !== command.attemptId) return cupConflict('Rehearsal Cup changed.')
  if (command.action === 'abandon') return changeRehearsal(config, ref.userId, ref.runId, current => {
    const active = rowFor(current, command)
    if (!active || active.attempt.id !== command.attemptId || active.rounds.length === active.attempt.rounds.length)
      return cupConflict('Rehearsal Cup changed.')
    return saveRow(current, command.week, { ...active, abandoned: true })
  }, now)
  const attempt = await newAttempt(config, ref, command, run)
  return changeRehearsal(config, ref.userId, ref.runId, current => {
    const active = rowFor(current, command)
    if (active?.previousAttemptId === command.attemptId) {
      requireSameAttemptTuning(active.attempt, command.playerTuning)
      return current
    }
    if (!active || active.attempt.id !== command.attemptId ||
        (!active.abandoned && active.rounds.length !== active.attempt.rounds.length)) return cupConflict('Cup cannot be restarted.')
    const startsUsed = rehearsalStartsUsed(active)
    requireCupStart(startsUsed)
    return saveRow(current, command.week, { ...newRow(attempt), issuedCount: active.issuedCount,
      startsUsed: startsUsed + 1, previousAttemptId: active.attempt.id })
  }, Date.now())
}

export async function rehearsalCupCommand(config: ApiConfig, ref: RunRef, command: CupAttemptCommand) {
  await rehearsalCupSelection(config, command.week, command.revision)
  let run: RehearsalRun
  let submission: Awaited<ReturnType<typeof submit>>['submission'] | undefined
  switch (command.action) {
    case 'issue': run = await issue(config, ref, command); break
    case 'restart-round': run = await issue(config, ref, command, command.sessionId); break
    case 'restart': case 'abandon': run = await restart(config, ref, command); break
    case 'submit': {
      const result = await submit(config, ref, command)
      run = result.run
      submission = result.submission
      break
    }
    case 'read': case 'resume': run = await readRehearsal(config, ref.userId, ref.runId, Date.now()); break
  }
  return { protocol: 1, attempt: rehearsalCupView(rowFor(run, command), Date.now()), ...(submission ? { submission } : {}) }
}
