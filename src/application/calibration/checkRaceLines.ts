import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { Track } from '@/domain/model'
import type { CarId } from '@/domain/carId'
import { cupRoundRaceSettings, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { MAX_LINE_ATTEMPTS } from './lineSearch'
import { mixedLine, REFERENCE_ATTEMPTS, type CupLineWitness } from './mixedLineSearch'
import { discoverRaceLine } from './raceLineSearch'

export interface RaceLineJob {
  readonly mixed?: { readonly driftSeconds: number; readonly target?: number }
  readonly car: CarId
  readonly content: string
  readonly index: number
  readonly roundSettings: readonly CupRoundSettings[] | undefined
}

export type RaceLineMessage =
  | { kind: 'search'; attempts: number; budget: number; best: number | null }
  | { kind: 'first'; line: CupLineWitness; settings: CupRoundSettings }
  | { kind: 'done'; best: CupLineWitness | null }
  | { kind: 'error'; error: string }

const STUDIO_LINE_BUDGET = MAX_LINE_ATTEMPTS
const PERCENT = 100
const REPORT_INTERVAL = STUDIO_LINE_BUDGET / PERCENT

function checkMixed(job: RaceLineJob, track: Track, settings: CupRoundSettings, post: (message: RaceLineMessage) => void) {
  if (!job.mixed) throw new Error('Missing mixed Cup settings.')
  const { driftSeconds, target } = job.mixed
  const scope = { car: job.car, index: job.index, track, settings, driftSeconds }
  const budget = target === undefined ? REFERENCE_ATTEMPTS : STUDIO_LINE_BUDGET
  const report = (attempts: number, best: number | null) => {
    if (attempts === 1 || attempts % Math.max(1, Math.floor(budget / PERCENT)) === 0) post({ kind: 'search', attempts, budget, best })
  }
  const line = mixedLine(scope, REFERENCE_ATTEMPTS, target === undefined ? report : () => undefined)
  if (!line) throw new Error('No clean calibration finish. Review the course, clock or car.')
  if (target === undefined) return post({ kind: 'done', best: line })
  const actual = line.driftPoints ?? line.timeMicros
  if (actual !== target) throw new Error('The saved target changed. Recalibrate the draft.')
  post({ kind: 'first', line, settings })
  const best = mixedLine(scope, STUDIO_LINE_BUDGET, report)
  post({ kind: 'done', best: best ?? line })
}

/** A worker owns exactly one track. Send its first replayable finish immediately
 * and keep searching. Only the server can issue a publication certificate. */
export async function checkRaceLine(job: RaceLineJob, post: (message: RaceLineMessage) => void) {
  const parsed = await parseSharedTrackImport(job.content)
  if (!parsed.ok) throw new Error(parsed.message)
  const settings = cupRoundRaceSettings(job.roundSettings, job.index, parsed.track.lighting)
  if (job.mixed) return checkMixed(job, parsed.track, settings, post)
  const result = discoverRaceLine(parsed.track, job.car, settings.laps, STUDIO_LINE_BUDGET, {
    goal: 'best',
    onFirstFinish: line => post({ kind: 'first', line, settings }),
    onAttempt: (attempts, best) => {
      if (attempts === 1 || attempts % REPORT_INTERVAL === 0) post({ kind: 'search', attempts, budget: STUDIO_LINE_BUDGET, best })
    },
  })
  post({ kind: 'done', best: result.best })
}
