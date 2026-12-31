import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RaceLineMessage } from './checkRaceLines'
import { certifyRaceLine } from './certifyRaceLine'

export type FirstFinish = Extract<RaceLineMessage, { kind: 'first' }>
export interface CupLineTask {
  readonly draftId: string
  readonly configuration: WeeklyCupConfiguration
  readonly request: (body: Record<string, unknown>) => Promise<unknown>
  readonly signal: AbortSignal
}

interface ProofEvents {
  waiting(index: number, fraction: number, phase: 'waiting' | 'verifying'): void
  accepted(index: number, timeMicros: number): void
  failed(index: number, message: string): void
}

/** Parallel search, one pending proof per owner. Never submit the later
 * improvements into the practice slot or overwrite a completed certificate. */
export function createCupLineQueue(task: CupLineTask, events: ProofEvents) {
  const { request, signal, draftId, configuration } = task
  const queued = new Set<number>()
  let tail = Promise.resolve()
  async function submit(round: number, finish: FirstFinish) {
    if (signal.aborted) return
    try {
      const result = await certifyRaceLine({
        request, draftId, round, settings: finish.settings, inputs: finish.line.inputs,
        calibration: configuration.snapshot.calibration, car: configuration.snapshot.car, revision: configuration.revision, signal,
        progress: (fraction, phase) => events.waiting(round, fraction, phase),
      })
      if (!signal.aborted) events.accepted(round, result.timeMicros)
    } catch (error) {
      if (!signal.aborted) events.failed(round, error instanceof Error ? error.message : 'Server verification failed.')
    }
  }
  return (round: number, finish: FirstFinish) => {
    if (queued.has(round)) return
    queued.add(round)
    tail = tail.then(() => submit(round, finish))
    return tail
  }
}
