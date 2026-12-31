import { parentPort, workerData } from 'node:worker_threads'
import { MANUAL_RECOVERY_COOLDOWN_SECONDS } from '@/application/race/manualRecoveryAvailability'
import { normalizeDriftGeometry, road } from '@/domain/race/driftLayouts'
import { decodeDriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { recoverDriftRun, startDriftRun, stepDriftRun } from '@/domain/race/driftRun'
import { RACE_TICK_SECONDS } from '@/domain/race/raceEngine'
import { DRIFT_PUBLICATION_WORKER, type DriftPublicationJob } from '../src/marketplace/driftPublicationWorker'

const RECOVERY_COOLDOWN_TICKS = Math.ceil(MANUAL_RECOVERY_COOLDOWN_SECONDS / RACE_TICK_SECONDS)

export function verifyDriftPublicationProof({ layout, proof: raw }: DriftPublicationJob): boolean {
  const proof = decodeDriftPublicationProof(raw)
  if (!proof) return false
  const ticks = proof.controls.reduce((total, [count]) => total + count, 0)
  let run = startDriftRun(road(normalizeDriftGeometry(layout)), proof.car, layout.laps, layout.seconds, { build: proof.build })
  if (ticks > run.limitTicks) return false
  let recoveryAvailable = 0
  for (const [count, steering, throttle, braking, recover] of proof.controls) {
    if (recover) {
      if (run.ticks < recoveryAvailable) return false
      run = recoverDriftRun(run)
      recoveryAvailable = run.ticks + RECOVERY_COOLDOWN_TICKS
    }
    const input = { steering, throttle, braking: braking === 1 }
    for (let index = 0; index < count; index++) {
      run = stepDriftRun(run, input)
      if (run.status !== 'driving') return run.status === 'finished' && run.ticks === ticks
    }
  }
  return false
}

if (parentPort && workerData === DRIFT_PUBLICATION_WORKER) {
  const port = parentPort
  port.once('message', (job: DriftPublicationJob) => port.postMessage(verifyDriftPublicationProof(job)))
}
