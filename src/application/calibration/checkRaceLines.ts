import { parseSharedTrackImport } from '@/application/library/trackImport'
import { isCarId, type CarId } from '@/domain/carId'
import { MAX_CUP_ROUNDS } from '@/domain/race/cupLineup'
import type { CupRoundSettings } from '@/domain/race/cupRoundSettings'
import { discoverRaceLine } from './raceLineSearch'

export interface RaceLineJob {
  readonly car: string
  readonly tracks: readonly string[]
  readonly roundSettings: readonly CupRoundSettings[]
}

export interface RaceLineUpdate {
  readonly index: number
  readonly completed: number
  readonly total: number
  readonly timeMicros: number | null
  readonly error?: string
}

type Post = (update: RaceLineUpdate) => void
export const STUDIO_LINE_BUDGET = 96
const TOTAL = STUDIO_LINE_BUDGET + 1

async function checkRound(job: RaceLineJob, car: CarId, index: number, post: Post) {
  const content = job.tracks[index]
  const settings = job.roundSettings[index]
  if (!content || !settings) throw new Error('Missing round settings or track.')
  post({ index, completed: 0, total: TOTAL, timeMicros: null })
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) throw new Error(parsed.message)
  const result = discoverRaceLine(parsed.track, car, settings.laps, STUDIO_LINE_BUDGET, {
    goal: 'best',
    onAttempt: (completed, timeMicros) => post({ index, completed, total: TOTAL, timeMicros }),
  })
  post({ index, completed: TOTAL, total: TOTAL, timeMicros: result.best?.timeMicros ?? null })
}

/** Local evidence only. The publication service owns certification. */
export async function checkRaceLines(job: RaceLineJob, post: Post) {
  const { car, tracks, roundSettings } = job
  if (!isCarId(car) || !tracks.length || tracks.length > MAX_CUP_ROUNDS || tracks.length !== roundSettings.length)
    throw new Error('Invalid Cup lineup.')
  for (let index = 0; index < tracks.length; index++) {
    try { await checkRound(job, car, index, post) }
    catch (error) {
      post({ index, completed: TOTAL, total: TOTAL, timeMicros: null,
        error: error instanceof Error ? error.message : 'Round check failed.' })
    }
  }
}
