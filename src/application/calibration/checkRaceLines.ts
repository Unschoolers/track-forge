import type { CupLineReport } from '@/domain/race/cupLineReport'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { Track } from '@/domain/model'
import type { CarId } from '@/domain/carId'
import { cupRoundRaceSettings, type CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { CUP_SEARCH_BUDGET, MAX_LINE_ATTEMPTS } from './lineSearch'
import { searchCupLineBatch, searchCupLineReference, MAX_REFERENCE_ATTEMPTS, type CupLineSearchScope, REFERENCE_ATTEMPTS, type CupLineWitness } from './mixedLineSearch'
import { discoverRaceLine } from './raceLineSearch'

export interface RaceLineJob {
  readonly mixed?: { readonly driftSeconds: number | null; readonly target?: number }
  readonly car: CarId
  readonly content: string
  readonly index: number
  readonly roundSettings: readonly CupRoundSettings[] | undefined
}

export type RaceLineMessage =
  | { kind: 'search'; attempts: number; budget: number; best: number | null }
  | { kind: 'first'; line: CupLineWitness; settings: CupRoundSettings }
  | { kind: 'done'; best: CupLineWitness | null; report?: CupLineReport }
  | { kind: 'error'; error: string }

const STUDIO_LINE_BUDGET = MAX_LINE_ATTEMPTS
const PERCENT = 100
const REPORT_INTERVAL = STUDIO_LINE_BUDGET / PERCENT

type Post = (message: RaceLineMessage) => void

// Preserve 192-attempt references, adaptive extensions and explicitly copied bests.
function reproduce(scope: CupLineSearchScope, target: number, post: Post) {
  const matches = (line: CupLineWitness | null) => (line?.driftPoints ?? line?.timeMicros) === target
  let result = searchCupLineBatch(scope, REFERENCE_ATTEMPTS)
  if (!matches(result.best)) {
    result = searchCupLineBatch(scope, MAX_REFERENCE_ATTEMPTS - result.attempts, result.checkpoint)
  }
  const shared = result.checkpoint
  let offset = 0
  for (const strategy of ['whole', 'sectors'] as const) {
    if (matches(result.best)) break
    result = searchCupLineBatch({ ...scope, strategy }, MAX_LINE_ATTEMPTS - shared.attempts, shared, (attempts, _, best) => {
      const completed = attempts + offset
      if (completed % REPORT_INTERVAL === 0) post({ kind: 'search', attempts: completed, budget: CUP_SEARCH_BUDGET, best })
    })
    offset += MAX_LINE_ATTEMPTS - shared.attempts
  }
  const line = result.best
  if (!line || !matches(line))
    throw new Error('The saved target changed. Recalibrate the draft.')
  post({ kind: 'first', line, settings: scope.settings })
  post({ kind: 'done', best: line })
}

function checkMixed(job: RaceLineJob, track: Track, settings: CupRoundSettings, post: Post) {
  if (!job.mixed) throw new Error('Missing mixed Cup settings.')
  const { driftSeconds, target } = job.mixed
  const scope = { car: job.car, index: job.index, track, settings, driftSeconds }
  if (target !== undefined) return reproduce(scope, target, post)
  const result = searchCupLineReference(scope, (attempts, _, best) => {
    if (attempts === 1 || attempts % Math.floor(MAX_REFERENCE_ATTEMPTS / PERCENT) === 0)
      post({ kind: 'search', attempts, budget: MAX_REFERENCE_ATTEMPTS, best })
  })
  const { best, attempts, convergence, quality } = result
  post({ kind: 'done', best, report: { completed: attempts, budget: attempts, quality, convergence,
    best: best?.driftPoints ?? best?.timeMicros ?? null } })
}

/** A worker owns exactly one track. Send its first replayable finish immediately
 * for the practice slot. The server continues optimization independently. */
export async function checkRaceLine(job: RaceLineJob, post: (message: RaceLineMessage) => void) {
  const parsed = await parseSharedTrackImport(job.content)
  if (!parsed.ok) throw new Error(parsed.message)
  const settings = cupRoundRaceSettings(job.roundSettings, job.index, parsed.track.lighting)
  if (job.mixed) return checkMixed(job, parsed.track, settings, post)
  const result = discoverRaceLine(parsed.track, job.car, settings.laps, STUDIO_LINE_BUDGET, {
    goal: 'finish',
    onFirstFinish: line => post({ kind: 'first', line, settings }),
    onAttempt: (attempts, best) => {
      if (attempts === 1 || attempts % REPORT_INTERVAL === 0) post({ kind: 'search', attempts, budget: STUDIO_LINE_BUDGET, best })
    },
  })
  post({ kind: 'done', best: result.best })
}
