import { parentPort, workerData } from 'node:worker_threads'
import { MANUAL_RECOVERY_COOLDOWN_SECONDS } from '@/application/race/manualRecoveryAvailability'
import { normalizeDriftGeometry, road, type Layout } from '@/domain/race/driftLayouts'
import { decodeDriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { recoverDriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { driftMasteryCourse } from '@/domain/track/driftMasteryCourse'
import { DRIFT_PUBLICATION_WORKER, type DriftPublicationJob, type DriftVerificationJob, type VerifiedDriftFinish } from '../src/marketplace/driftPublicationWorker'

const RECOVERY_COOLDOWN_TICKS = Math.ceil(MANUAL_RECOVERY_COOLDOWN_SECONDS / RACE_TICK_SECONDS)
const MS_PER_SECOND = 1000

function replayDrift({ layout, proof: raw }: DriftPublicationJob) {
  const proof = decodeDriftPublicationProof(raw)
  if (!proof) return null
  const normalized = normalizeDriftGeometry(layout)
  const ticks = proof.controls.reduce((total, [count]) => total + count, 0)
  let run = startDriftRun(road(normalized), proof.car, normalized.laps, normalized.seconds, { build: proof.build })
  if (ticks > run.limitTicks) return null
  let recoveryAvailable = 0
  for (const [count, steering, throttle, braking, recover] of proof.controls) {
    if (recover) {
      if (run.ticks < recoveryAvailable) return null
      run = recoverDriftRun(run)
      recoveryAvailable = run.ticks + RECOVERY_COOLDOWN_TICKS
    }
    const input = { steering, throttle, braking: braking === 1 }
    for (let index = 0; index < count; index++) {
      run = stepDriftRun(run, input)
      if (run.status !== 'driving') return run.status === 'finished' && run.ticks === ticks ? { run, normalized } : null
    }
  }
  return null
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
  return { course: driftMasteryCourse(normalized), score: run.score.banked, elapsedMs }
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
