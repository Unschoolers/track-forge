import { DEFAULT_VERIFIED_CUP_RIVAL, type VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { RaceSessionPort, RaceSessionSnapshot } from './raceSession'
import type { GhostRun } from './ghostReplay'
import type { Track } from '@/domain/model'
import { sameCupPlayerTuning } from '@/domain/race/replayContract'
import type { PlayerTuning } from '@/domain/race/playerTuning'
import { isVerifiedCup, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { cupDriftSeconds, cupTarget, mixedCupBreakdown, scoreCupRound, type CupRoundTarget, type MixedCupRoundResult } from '@/domain/race/mixedCup'
import { cupRoundRaceSettings } from '@/domain/race/cupRoundSettings'
import { encodeRankedProof, type RankedRaceSession } from '@/application/progression/rankedRaceTransport'
import { validatedCourse } from './remoteCupCourseCache'
import { prepareFrozenDriftCourse } from './driftPreview'
import { decodeOfficialAttempt, decodeOfficialRival, decodeOfficialSubmission, finishedOfficialCupRun, officialAttemptSessionId, officialRoundTicket, savedOfficialCupTuning, type OfficialAttempt } from './officialCupTransport'

interface Dependencies {
  readonly cloud: CloudProgressPort | undefined
  readonly race: RaceSessionPort
  readonly snapshot: () => AppSnapshot
  readonly update: (state: AppSnapshot) => void
}
interface Run {
  readonly owner: string
  readonly epoch: number | undefined
  readonly abort: AbortController
  readonly configuration: WeeklyCupConfiguration
  readonly previousTrack: Track | null
  readonly requestedTuning: PlayerTuning | undefined
  attempt?: OfficialAttempt | undefined
  ticket?: RankedRaceSession
  track?: Track
  runId?: number
  raw?: string
  driftPoints?: number
  ghostNotice?: string
  busy: boolean
}
interface ReadyCourse {
  readonly track: Track
  readonly contentDigest: string
}
interface RivalPin {
  readonly owner: string
  readonly epoch: number | undefined
  readonly week: number
  readonly revision: string
  readonly attemptId: string
  choice: VerifiedCupRival
  projection?: string | null
}
type Presentation = NonNullable<AppSnapshot['cupPractice']>
type VerifiedSubmission = Extract<ReturnType<typeof decodeOfficialSubmission>, { status: 'verified' }>
type Begin = 'continue' | 'restart' | 'abandon'
type ReviewCommand = Extract<AppCommand, { type: 'review-verified-cup' }>
type EntryCommand = Extract<AppCommand, { type: 'prepare-weekly-cup' | 'start-weekly-cup' | 'restart-verified-cup' | 'abandon-verified-cup' }>
const microsPerMillisecond = 1000
const pending = (attempt: OfficialAttempt) => ['pending', 'staged', 'finalizing'].includes(attempt.status)

function lineupScore(targets: readonly CupRoundTarget[], results: readonly MixedCupRoundResult[]) {
  const rounds = results.map((result, index) => {
    const target = targets[index]
    if (!target) throw new Error('Missing Cup round target.')
    return { kind: result.kind, points: scoreCupRound(target, result) }
  })
  return { rounds, points: rounds.reduce((total, round) => total + round.points, 0) }
}

function verifiedMetric(result: MixedCupRoundResult | undefined, timeMs: number) {
  return result?.kind === 'drift' ? { driftPoints: result.score }
    : { verifiedTimeMicros: result?.timeMicros ?? timeMs * microsPerMillisecond }
}

function submissionMetrics(run: Run, submission: VerifiedSubmission): Partial<Presentation> {
  const { result, timeMs } = submission
  const metric = verifiedMetric(result, timeMs)
  const { calibration } = run.configuration.snapshot
  const results = submission.attempt.mixedRoundResults
  if (calibration && 'rounds' in calibration) {
    if (!results) throw new Error('Missing verified Cup results.')
    return { ...metric, lineupScore: lineupScore(calibration.rounds, results) }
  }
  if (result?.kind !== 'drift') return metric
  const race = results?.[0]
  if (!calibration || race?.kind !== 'race') throw new Error('Mixed Cup scoring is unavailable.')
  const score = mixedCupBreakdown(calibration, race.timeMicros, result.score)
  return { driftPoints: result.score, mixedScore: { ...score, raceMicros: race.timeMicros } }
}

function playableCourse(track: Track, configuration: WeeklyCupConfiguration, index: number): Track {
  const { calibration, roundSettings } = configuration.snapshot
  const seconds = cupDriftSeconds(calibration, index)
  if (seconds === undefined) return track
  const { laps } = cupRoundRaceSettings(roundSettings, index, track.lighting)
  return prepareFrozenDriftCourse(track, laps, seconds)
}

export class OfficialCupFlow {
  private run: Run | undefined
  private rivalPin: RivalPin | undefined
  constructor(private readonly dependencies: Dependencies) {}
  private get state() { return this.dependencies.snapshot() }
  private current(run: Run): boolean {
    const cloud = this.dependencies.cloud
    return this.run === run && !run.abort.signal.aborted && cloud?.snapshot()?.userId === run.owner &&
      cloud.accountEpoch?.() === run.epoch
  }
  destroy(): void {
    this.run?.abort.abort()
    this.run = undefined
  }
  dispatch(command: AppCommand): boolean {
    switch (command.type) {
      case 'review-verified-cup':
        this.review(command)
        return true
      case 'prepare-weekly-cup':
      case 'start-weekly-cup':
      case 'restart-verified-cup':
      case 'abandon-verified-cup':
        return this.dispatchEntry(command)
      default:
        return this.run ? this.dispatchRun(this.run, command) : false
    }
  }
  private reviewable(command: ReviewCommand): boolean {
    const menu = this.state.weeklyCupMenu
    return menu?.status === 'ready' && menu.week === command.week && menu.configuration.revision === command.revision &&
      isVerifiedCup(menu.configuration.snapshot)
  }
  private review(command: ReviewCommand): void {
    const { overlay, mode, weeklyCupLoading } = this.state
    if (this.run || weeklyCupLoading || mode !== 'home' || overlay.type !== 'cup' || overlay.view !== 'weekly') return
    if (!this.reviewable(command)) return
    const { cloud } = this.dependencies
    const owner = cloud?.snapshot()?.userId
    if (!owner) return
    const { week, revision, attemptId, rival, rivalName } = command
    const preparation = { week, revision, attemptId, rival, rivalName, owner, epoch: cloud?.accountEpoch?.() }
    this.dependencies.update({ ...this.state, overlay: { ...overlay, preparation }, notice: null })
  }
  private checkEntry(run: Run, action: Begin, attempt: OfficialAttempt | null, expectedId?: string): void {
    const { overlay } = this.state
    const changed = 'Cup attempt changed. Review the current attempt before continuing.'
    if (action === 'continue') {
      if (!attempt) this.checkPreparation(run, null)
      else if (overlay.type === 'cup' && overlay.preparation) throw new Error(changed)
      return
    }
    if (!attempt || attempt.attemptId !== expectedId) throw new Error(changed)
    if (action === 'restart') {
      if (!finishedOfficialCupRun(attempt)) throw new Error('This Cup run is still active. Continue the current attempt.')
      if (attempt.remainingStarts === 0) throw new Error('No Cup runs remaining.')
      this.checkPreparation(run, attempt.attemptId)
    }
  }
  private checkPreparation(run: Run, attemptId: string | null): void {
    const { overlay } = this.state
    const review = overlay.type === 'cup' && overlay.view === 'weekly' ? overlay.preparation : undefined
    if (!review || review.owner !== run.owner || review.epoch !== run.epoch || review.attemptId !== attemptId ||
      review.revision !== run.configuration.revision || review.week !== run.configuration.snapshot.week) {
      throw new Error('Prepare the current Cup before starting a new run.')
    }
  }
  private dispatchEntry(command: EntryCommand): boolean {
    const menu = this.state.weeklyCupMenu
    if (menu?.status !== 'ready' || menu.week !== command.week || !isVerifiedCup(menu.configuration.snapshot)) return false
    const action = command.type === 'restart-verified-cup' ? 'restart' : command.type === 'abandon-verified-cup' ? 'abandon' : 'continue'
    const expectedId = 'attemptId' in command ? command.attemptId : undefined
    if (!this.run) void this.begin(menu.configuration, action, expectedId, 'rival' in command ? command.rival : undefined)
    return true
  }
  private dispatchRun(run: Run, command: AppCommand): boolean {
    switch (command.type) {
      case 'go-home':
      case 'close-overlay':
      case 'abandon-race':
        this.leave()
        return true
      case 'restart-race':
        if (this.state.overlay.type === 'pause') void this.restartPaused(run)
        else void this.advance(run, true)
        return true
      case 'next-cup-practice':
        void this.advance(run, false)
        return true
      case 'pause-race': return false
      case 'resume-race': return run.busy
      default: return true
    }
  }
  private async request(run: Run, action: string, fields: Record<string, unknown> = {}): Promise<OfficialAttempt | null> {
    return decodeOfficialAttempt(await this.requestPayload(run, action, fields), run.configuration)
  }
  private async requestPayload(run: Run, action: string, fields: Record<string, unknown>): Promise<unknown> {
    const cloud = this.dependencies.cloud
    if (!cloud?.officialCupAttempt || !this.current(run)) throw new Error('Verified Cup account changed.')
    const result = await cloud.officialCupAttempt({ protocol: 1, action, week: run.configuration.snapshot.week,
      revision: run.configuration.revision, ...fields }, run.abort.signal)
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    return result
  }
  private createRun(configuration: WeeklyCupConfiguration, owner: string): Run {
    return { owner, epoch: this.dependencies.cloud?.accountEpoch?.(),
      abort: new AbortController(), previousTrack: this.state.currentTrack, configuration, busy: true,
      requestedTuning: savedOfficialCupTuning(configuration, this.state.preferences.playerBuilds) }
  }
  private async begin(configuration: WeeklyCupConfiguration, action: Begin, expectedId?: string, rival?: VerifiedCupRival): Promise<void> {
    const account = this.dependencies.cloud?.snapshot()
    if (!account || !this.dependencies.race.startProofCapture || !this.dependencies.race.proofCaptureResult) {
      this.dependencies.update({ ...this.state, notice: 'Sign in on a compatible device to race the verified Cup.' })
      return
    }
    const run = this.createRun(configuration, account.userId)
    this.run = run
    this.dependencies.update({ ...this.state, weeklyCupLoading: true, notice: null })
    try {
      const attempt = await this.request(run, 'read')
      this.checkEntry(run, action, attempt, expectedId)
      await this.enterRun(run, action, attempt, rival)
    } catch (error) { this.failed(run, error) }
    finally { run.busy = false }
  }
  private async enterRun(run: Run, action: Begin, attempt: OfficialAttempt | null, rival?: VerifiedCupRival): Promise<void> {
    const firstCourse = action === 'restart' && attempt ? await this.loadCourse(run, 0) : undefined
    run.attempt = await this.prepareAttempt(run, attempt, action) ?? undefined
    if (this.run !== run) return
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    const choice = action === 'restart' || !attempt ? rival : undefined
    await this.nextRound(run, choice, firstCourse)
  }
  private async prepareAttempt(run: Run, attempt: OfficialAttempt | null, action: Begin): Promise<OfficialAttempt | null> {
    if (action === 'abandon') {
      if (!attempt || attempt.status === 'complete') throw new Error('No unfinished Cup to abandon.')
      await this.request(run, 'abandon', { attemptId: attempt.attemptId })
      this.leave('Attempt abandoned. Your published best is unchanged.')
      return null
    }
    if (action === 'restart' && attempt) {
      const restarted = await this.request(run, 'restart', { attemptId: attempt.attemptId, ...this.requestedBuild(run) })
      if (!restarted || !sameCupPlayerTuning(restarted.playerTuning, run.requestedTuning))
        throw new Error('Cup run build changed. Reopen the Cup.')
      return restarted
    }
    if (attempt && pending(attempt)) {
      const resumed = await this.request(run, 'resume')
      if (!resumed || !sameCupPlayerTuning(resumed.playerTuning, attempt.playerTuning))
        throw new Error('Cup run build changed. Reopen the Cup.')
      return resumed
    }
    return attempt
  }
  private requestedBuild(run: Run): { playerTuning?: PlayerTuning } {
    return run.requestedTuning ? { playerTuning: run.requestedTuning } : {}
  }

  private presentation(run: Run, status: Presentation['status'], round = (run.attempt?.roundTimesMs.length ?? 0) + 1): Presentation {
    const { snapshot } = run.configuration
    const target = cupTarget(snapshot.calibration, round - 1)
    return { title: snapshot.title, round, totalRounds: snapshot.trackIds.length,
      ...(target ? { roundKind: target.kind } : {}),
      ...(run.driftPoints === undefined ? {} : { driftPoints: run.driftPoints }),
      certifying: true, competitive: true, remainingRestarts: run.attempt?.remainingRestarts ?? 0, status }
  }
  private async nextRound(run: Run, choice = DEFAULT_VERIFIED_CUP_RIVAL, readyCourse?: ReadyCourse): Promise<void> {
    if (!this.current(run)) return
    const attempt = run.attempt
    if (attempt && pending(attempt)) { this.leave('Proof pending. Open the Cup to check verification again.'); return }
    if (attempt?.status === 'complete') {
      this.leave(this.dependencies.cloud?.rehearsalKey?.() ? 'Rehearsal Cup verified.' : 'Cup verified. Your personal best and rewards are saved.')
      return
    }
    if (attempt && ['closed', 'withdrawn', 'abandoning'].includes(attempt.status)) {
      this.leave(attempt.status === 'abandoning' ? 'Run abandoned.' : 'This attempt is closed.')
      return
    }
    const index = attempt?.roundTimesMs.length ?? 0
    const id = run.configuration.snapshot.trackIds[index]
    const course = readyCourse && readyCourse.track.id === id ? readyCourse : await this.loadCourse(run, index)
    const issued = await this.issueRound(run, attempt)
    if (issued.roundTimesMs.length !== index) throw new Error('Cup round changed. Reopen the Cup to continue.')
    run.attempt = issued
    const rival = this.pinRival(run, issued.attemptId, choice)
    await this.launch(run, issued, rival, course)
  }

  private async issueRound(run: Run, attempt: OfficialAttempt | undefined): Promise<OfficialAttempt> {
    const previousSession = attempt?.status === 'issued' ? officialAttemptSessionId(attempt) : undefined
    if (attempt?.status === 'issued' && !previousSession) throw new Error('Invalid issued Cup session.')
    const issued = await (previousSession ? this.request(run, 'restart-round', { sessionId: previousSession }) : this.request(run, 'issue', attempt ? {} : this.requestedBuild(run)))
    if (issued?.status !== 'issued') throw new Error('No verified round issued. Reopen the Cup to retry.')
    this.assertIssuedRound(attempt, issued, previousSession)
    if (!sameCupPlayerTuning(issued.playerTuning, attempt ? attempt.playerTuning : run.requestedTuning))
      throw new Error('Cup run build changed. Reopen the Cup.')
    return issued
  }

  private assertIssuedRound(previous: OfficialAttempt | undefined, issued: OfficialAttempt, replaced: string | undefined): void {
    if (previous && (issued.attemptId !== previous.attemptId || issued.roundTimesMs.length !== previous.roundTimesMs.length))
      throw new Error('Cup attempt changed. Reopen the Cup to continue.')
    if (replaced !== undefined && officialAttemptSessionId(issued) === replaced)
      throw new Error('Server did not replace the Cup session.')
  }
  private async loadCourse(run: Run, index: number): Promise<ReadyCourse> {
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    const cloud = this.dependencies.cloud
    const { configuration } = run
    const id = configuration.snapshot.trackIds[index]
    if (!id || !cloud?.weeklyCupCourse) throw new Error('Verified Cup course unavailable.')
    const course = await cloud.weeklyCupCourse(configuration.snapshot.week, configuration.revision, id, run.abort.signal)
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    const track = await validatedCourse(course, id)
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    return { track: playableCourse(track, configuration, index), contentDigest: course.contentDigest }
  }
  private async launch(run: Run, attempt: OfficialAttempt, rival: RivalPin, course: ReadyCourse): Promise<void> {
    const { track, contentDigest } = course
    const index = attempt.roundTimesMs.length
    const ticket = await officialRoundTicket(attempt, run.configuration, track, contentDigest)
    const mixed = Boolean(run.configuration.snapshot.calibration)
    const ghost = mixed ? null : await this.rivalGhost(run, ticket, rival, index)
    if (this.run !== run) return
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    run.track = track
    run.ticket = ticket
    delete run.raw
    delete run.driftPoints
    run.runId = this.startCapture(run, ticket, track, ghost)
    this.dependencies.update({ ...this.state, currentTrack: track, mode: 'race', paused: false, overlay: { type: 'none' },
      weeklyCupLoading: false, cupPractice: this.presentation(run, 'racing'), notice: run.ghostNotice ?? null,
      ...(!mixed ? { verifiedCupRival: { attemptId: attempt.attemptId, epoch: run.epoch, kind: rival.choice.kind } } : {}) })
  }
  private startCapture(run: Run, ticket: RankedRaceSession, track: Track,
    ghost: { readonly run: GhostRun; readonly name: string } | null): number {
    const race = this.dependencies.race
    if (run.configuration.snapshot.calibration) {
      race.startProofCapture?.(track, ticket.setup, undefined, { driftAutoAccelerate: this.state.preferences.pedalMode !== 'manual' })
    } else race.startProofCapture?.(track, ticket.setup, ghost ?? undefined)
    const snapshot = race.snapshot()
    if (race.proofCaptureResult?.()?.status !== 'recording' || snapshot.runId === undefined || snapshot.track !== track)
      throw new Error('Verified input capture could not start.')
    return snapshot.runId
  }
  private pinRival(run: Run, attemptId: string, choice: VerifiedCupRival): RivalPin {
    const { owner, epoch, configuration } = run
    const { revision, snapshot: { week } } = configuration
    const previous = this.rivalPin
    if (previous?.owner === owner && previous.epoch === epoch && previous.week === week &&
        previous.revision === revision && previous.attemptId === attemptId) return previous
    this.rivalPin = { owner, epoch, week, revision, attemptId, choice }
    return this.rivalPin
  }
  private async rivalGhost(run: Run, ticket: RankedRaceSession, rival: RivalPin, index: number) {
    const cloud = this.dependencies.cloud
    if (!this.current(run)) throw new Error('Verified Cup account changed.')
    if (cloud?.rehearsalKey?.()) {
      run.ghostNotice = 'Rehearsal races run without a public rival.'
      return null
    }
    const soloNotice = 'Rival ghost unavailable. Racing solo. Your verified time still counts.'
    run.ghostNotice = soloNotice
    const fetchRival = cloud?.verifiedCupLeaderRound?.bind(cloud)
    if (!fetchRival || rival.projection === null) return null
    const load = async (choice: VerifiedCupRival, projection?: string) => {
      const response = await fetchRival(rival.week, index, projection, run.abort.signal, choice)
      if (!this.current(run)) throw new Error('Verified Cup account changed.')
      return decodeOfficialRival(response, run.configuration, { roundIndex: index, car: ticket.setup.car, laps: ticket.setup.laps }, choice, projection)
    }
    try {
      let ghost = await load(rival.choice, rival.projection)
      if (!ghost && rival.projection === undefined && rival.choice.kind !== 'leader') {
        const leader: VerifiedCupRival = { kind: 'leader' }
        ghost = await load(leader)
        if (ghost) {
          rival.choice = leader
          run.ghostNotice = 'Selected rival unavailable. Racing the world leader instead.'
        }
      }
      rival.projection ??= ghost?.projectionId ?? null
      if (ghost && run.ghostNotice === soloNotice) delete run.ghostNotice
      return ghost
    } catch (error) {
      if (!this.current(run)) throw error
      run.ghostNotice = 'Rival replay could not be loaded. Racing solo. Your verified time still counts.'
      return null
    }
  }
  observe(snapshot: RaceSessionSnapshot): boolean {
    const run = this.run
    if (!run || !snapshot.setup?.cupPractice) return false
    if (!this.current(run)) { this.leave(); return true }
    if (!snapshot.result || this.state.cupPractice?.status !== 'racing') return true
    try { this.captureFinish(run, snapshot) }
    catch (error) { this.failed(run, error); return true }
    const notice = snapshot.result.outcome === 'timeout' ? 'Drift time expired.' : 'Track not completed.'
    this.dependencies.update({ ...this.state, paused: true, overlay: { type: 'results' },
      cupPractice: this.presentation(run, run.raw ? 'ready' : 'retry'),
      notice: run.raw ? null : notice })
    return true
  }
  private captureFinish(run: Run, snapshot: RaceSessionSnapshot): void {
    if (!run.ticket || snapshot.runId !== run.runId || snapshot.track !== run.track) return
    const drift = snapshot.setup?.driftTrial?.read()
    if (drift) run.driftPoints = drift.score.banked
    if (snapshot.result?.outcome !== 'finished') return
    const capture = this.dependencies.race.proofCaptureResult?.()
    if (capture?.status === 'complete') run.raw = encodeRankedProof(run.ticket, capture.controls)
  }
  private async restartPaused(run: Run): Promise<void> {
    if (!this.current(run) || run.busy || !run.attempt?.remainingRestarts) return
    run.busy = true
    this.dependencies.update({ ...this.state, cupPractice: this.presentation(run, 'loading'), notice: null })
    try { await this.nextRound(run) }
    catch (error) { this.failed(run, error) }
    finally { run.busy = false }
  }
  private staleTicketState(fresh: OfficialAttempt, ticket: RankedRaceSession): boolean {
    const index = ticket.setup.cup?.roundIndex ?? 0
    return ['closed', 'withdrawn', 'abandoning'].includes(fresh.status) || fresh.roundTimesMs.length > index ||
      (fresh.status === 'issued' && officialAttemptSessionId(fresh) !== ticket.sessionId)
  }
  private reconcileFailedTape(run: Run, fresh: OfficialAttempt | null, ticket: RankedRaceSession): string | undefined {
    if (!fresh || fresh.attemptId !== ticket.setup.cup?.attemptId || !sameCupPlayerTuning(fresh.playerTuning, ticket.setup.playerTuning)) {
      this.leave('Cup attempt changed. Reopen the Cup to continue.')
      return
    }
    run.attempt = fresh
    if (this.staleTicketState(fresh, ticket)) {
      this.leave('Cup attempt state changed. Reopen the Cup to continue.')
      return
    }
    if (fresh.status !== 'ready') return
    delete run.raw
    return fresh.remainingRestarts ? 'Track session ended. Restart this track.' : 'Track session ended. No restarts left in this Cup run.'
  }
  private async checkFailedRequest(run: Run, ticket: RankedRaceSession, error: unknown): Promise<string> {
    const message = error instanceof Error ? error.message : 'Time check unavailable. Try again.'
    try {
      const fresh = await this.request(run, 'read')
      return this.reconcileFailedTape(run, fresh, ticket) ?? message
    } catch (readError) {
      return `${message} · Could not confirm server state: ${readError instanceof Error ? readError.message : 'Unavailable'}`
    }
  }
  private async recoverCapturedRound(run: Run, ticket: RankedRaceSession, error: unknown, restarting: boolean): Promise<void> {
    const round = (ticket.setup.cup?.roundIndex ?? 0) + 1
    const notice = await this.checkFailedRequest(run, ticket, error)
    if (!this.current(run)) return
    const presentation = this.presentation(run, run.raw ? 'ready' : 'retry', round)
    // A lost response may hide an accepted submission. Only resending the same input is safe.
    const uncertain = run.raw && (!restarting || run.attempt?.status !== 'issued')
    const cupPractice = uncertain ? { ...presentation, proofState: 'unconfirmed' as const } : presentation
    this.dependencies.update({ ...this.state, cupPractice, notice })
  }
  private canRestartTrack(run: Run): boolean {
    const result = this.state.cupPractice
    if (!result || result.proofState || !run.attempt?.remainingRestarts) return false
    if (result.status === 'ready') return run.attempt.status === 'issued' && Boolean(run.raw)
    return result.status === 'retry' && (run.attempt.status === 'issued' || run.attempt.status === 'ready')
  }
  private async advance(run: Run, retry: boolean): Promise<void> {
    if (this.run !== run) return
    if (!this.current(run)) { this.leave('Verified Cup account changed.'); return }
    if (run.busy || this.state.overlay.type !== 'results' || (retry && !this.canRestartTrack(run))) return
    run.busy = true
    try { await this.advanceRound(run, retry) }
    catch (error) { await this.handleAdvanceFailure(run, error, retry) }
    finally { run.busy = false }
  }
  private async advanceRound(run: Run, retry: boolean): Promise<void> {
    const result = this.state.cupPractice
    if (!result) return
    if (retry) {
      this.dependencies.update({ ...this.state, cupPractice: this.presentation(run, 'loading'), notice: null })
      await this.nextRound(run)
      return
    }
    if (result.status === 'complete') { await this.nextRound(run); return }
    if (result.status === 'ready' && run.raw && run.ticket) await this.submitRound(run, run.ticket, run.raw)
  }
  private async handleAdvanceFailure(run: Run, error: unknown, restarting: boolean): Promise<void> {
    if (this.current(run)) {
      if (run.raw && run.ticket) await this.recoverCapturedRound(run, run.ticket, error, restarting)
      else this.failed(run, error)
    }
    if (!this.current(run) && this.run === run) this.leave('Verified Cup account changed.')
  }
  private async submitRound(run: Run, ticket: RankedRaceSession, raw: string): Promise<void> {
    const round = (ticket.setup.cup?.roundIndex ?? 0) + 1
    this.dependencies.update({ ...this.state, cupPractice: this.presentation(run, 'saving', round), notice: null })
    const response = await this.requestPayload(run, 'submit', { sessionId: ticket.sessionId, raw })
    const result = decodeOfficialSubmission(response, run.configuration, ticket)
    run.attempt = result.attempt
    const metric = ticket.setup.cup?.driftSeconds === undefined ? 'Time' : 'Drift score'
    if (result.status === 'pending') {
      this.dependencies.update({ ...this.state, cupPractice: { ...this.presentation(run, 'ready', round), proofState: 'accepted' },
        notice: `${metric} check pending. Checking again costs no restarts.` })
      return
    }
    if (result.status !== 'verified') {
      delete run.raw
      this.dependencies.update({ ...this.state, cupPractice: this.presentation(run, 'retry', round), notice: `This ${metric.toLowerCase()} couldn’t be verified.` })
      return
    }
    delete run.raw
    const moreTracks = round < run.configuration.snapshot.trackIds.length
    if (moreTracks && (result.attempt.status !== 'ready' || result.attempt.roundTimesMs.length !== round)) {
      this.leave('Cup attempt changed. Reopen the Cup to continue.')
      return
    }
    this.dependencies.update({ ...this.state, cupPractice: { ...this.presentation(run, 'complete', round),
      ...submissionMetrics(run, result) }, notice: null })
    if (moreTracks) await this.nextRound(run)
  }
  private failed(run: Run, error: unknown): void {
    if (this.current(run)) this.leave(error instanceof Error ? error.message : 'Verified Cup unavailable.')
    else if (this.run === run) this.leave('Verified Cup account changed.')
  }
  private leave(notice: string | null = null): void {
    const previousTrack = this.run?.previousTrack ?? null
    const wasRacing = this.state.mode === 'race'
    this.destroy()
    if (wasRacing) this.dependencies.race.stop()
    this.dependencies.update({ ...this.state, currentTrack: previousTrack, mode: 'home', paused: false,
      cupPractice: undefined, weeklyCupLoading: false, overlay: { type: 'cup', view: 'weekly' }, notice })
  }
}
