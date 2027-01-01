import { parentPort, workerData } from 'node:worker_threads'
import { MANUAL_RECOVERY_COOLDOWN_SECONDS } from '@/application/race/manualRecoveryAvailability'
import { normalizeDriftGeometry, road, type Layout } from '@/domain/race/driftLayouts'
import { decodeDriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { bankedDriftSkill, driftSkillGoal, type DriftSkillGoal } from '@/domain/race/driftSkillGoal'
import type { SoloDriftFacts } from '@/domain/progression/driftMastery'
import type { DriverInput } from '@/domain/race/raceState'
import { recoverDriftRun, startDriftRun, stepDriftRun, type DriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { DRIFT_PUBLICATION_WORKER, type DriftPublicationJob, type DriftVerificationJob, type VerifiedDriftFinish } from '../src/marketplace/driftPublicationWorker'

const RECOVERY_COOLDOWN_TICKS = Math.ceil(MANUAL_RECOVERY_COOLDOWN_SECONDS / RACE_TICK_SECONDS)
const MS_PER_SECOND = 1000

interface ReplayEvidence {
  clean: boolean
  skill: boolean
  readonly goal: DriftSkillGoal
}

function replaySegment(run: DriftRun, input: DriverInput, count: number, evidence: ReplayEvidence): DriftRun {
  for (let index = 0; index < count && run.status === 'driving'; index++) {
    const before = run
    run = stepDriftRun(run, input)
    if (!run.progress.inBounds) evidence.clean = false
    if (bankedDriftSkill(evidence.goal, before.score, run.score)) evidence.skill = true
  }
  return run
}

function replayDrift({ layout, proof: raw }: DriftPublicationJob):
  { readonly run: DriftRun; readonly normalized: Layout; readonly objectives: SoloDriftFacts } | null {
  const proof = decodeDriftPublicationProof(raw)
  if (!proof) return null
  const normalized = normalizeDriftGeometry(layout)
  const ticks = proof.controls.reduce((total, [count]) => total + count, 0)
  let run = startDriftRun(road(normalized), proof.car, normalized.laps, normalized.seconds, { build: proof.build })
  if (ticks > run.limitTicks) return null
  const evidence: ReplayEvidence = { clean: true, skill: false, goal: driftSkillGoal(run.course) }
  let recoveryAvailable = 0
  for (const [count, steering, throttle, braking, recover] of proof.controls) {
    if (recover) {
      if (run.ticks < recoveryAvailable) return null
      evidence.clean = false
      run = recoverDriftRun(run)
      recoveryAvailable = run.ticks + RECOVERY_COOLDOWN_TICKS
    }
    run = replaySegment(run, { steering, throttle, braking: braking === 1 }, count, evidence)
    if (run.status !== 'driving') break
  }
  if (run.status !== 'finished' || run.ticks !== ticks) return null
  return { run, normalized, objectives: { clean: evidence.clean, skill: evidence.skill } }
}

export function verifyDriftPublicationProof(job: DriftPublicationJob): boolean {
  return replayDrift(job) !== null
}

function layoutCourse(raw: DriftPublicationJob['layout']): string | null {
  let layout: Layout
  try { layout = normalizeDriftGeometry(raw) } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) return null
    throw error
  }
  return driftMasteryCourse(layout)
}

function verifyDriverFinish(job: DriftPublicationJob): VerifiedDriftFinish | null {
  const replay = replayDrift(job)
  if (!replay) return null
  const { run, normalized } = replay
  const elapsedMs = Math.ceil((run.ticks - 1 + (run.progress.finishFraction ?? 1)) * RACE_TICK_SECONDS * MS_PER_SECOND)
  return { course: driftMasteryCourse(normalized), score: run.score.banked, elapsedMs, objectives: replay.objectives }
}

function verify(job: DriftVerificationJob): unknown {
  switch (job.kind) {
    case 'layout': return layoutCourse(job.layout)
    case 'publication': return verifyDriftPublicationProof(job)
    case 'finish': return verifyDriverFinish(job)
  }
}

if (parentPort && workerData === DRIFT_PUBLICATION_WORKER) {
  const port = parentPort
  port.once('message', (job: DriftVerificationJob) => port.postMessage(verify(job)))
}
