import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { CarId } from '@/domain/carId'
import { cupRoundRaceSettings, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { MAX_LINE_ATTEMPTS } from './lineSearch'
import { discoverRaceLine, type RaceLineWitness } from './raceLineSearch'

export interface RaceLineJob {
  readonly car: CarId
  readonly content: string
  readonly index: number
  readonly roundSettings: readonly CupRoundSettings[] | undefined
}

export type RaceLineMessage =
  | { kind: 'search'; attempts: number; budget: number; best: number | null }
  | { kind: 'first'; line: RaceLineWitness; settings: CupRoundSettings }
  | { kind: 'done'; best: RaceLineWitness | null }
  | { kind: 'error'; error: string }

const STUDIO_LINE_BUDGET = MAX_LINE_ATTEMPTS
const REPORT_INTERVAL = STUDIO_LINE_BUDGET / 100

/** A worker owns exactly one track. Send its first replayable finish immediately
 * and keep searching. Only the server can issue a publication certificate. */
export async function checkRaceLine(job: RaceLineJob, post: (message: RaceLineMessage) => void) {
  const parsed = await parseSharedTrackImport(job.content)
  if (!parsed.ok) throw new Error(parsed.message)
  const settings = cupRoundRaceSettings(job.roundSettings, job.index, parsed.track.lighting)
  const result = discoverRaceLine(parsed.track, job.car, settings.laps, STUDIO_LINE_BUDGET, {
    goal: 'best',
    onFirstFinish: line => post({ kind: 'first', line, settings }),
    onAttempt: (attempts, best) => {
      if (attempts === 1 || attempts % REPORT_INTERVAL === 0) post({ kind: 'search', attempts, budget: STUDIO_LINE_BUDGET, best })
    },
  })
  post({ kind: 'done', best: result.best })
}
