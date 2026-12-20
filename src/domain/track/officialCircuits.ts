import { decodeTrack } from '@/domain/track/trackCodec'
import { buildOfficialCupTracks } from './officialCupTracks'

export const { circuits: OFFICIAL_CIRCUITS, rallyFinale: RALLY_FINALE } = buildOfficialCupTracks()

// Frozen event courses are immutable built-ins, also available for practice.
const eventCourseSources = import.meta.glob<unknown>('./courses/*.json', { eager: true, import: 'default' })
export const EVENT_COURSES = Object.entries(eventCourseSources).sort(([left], [right]) => left.localeCompare(right)).map(([file, source]) => {
  const track = decodeTrack(source, 0)
  if (track?.origin !== 'seeded' || !track.id.startsWith('official-'))
    throw new Error(`Invalid built-in event course: ${file}`)
  return { track }
})

export const OFFICIAL_COURSES = [
  ...OFFICIAL_CIRCUITS,
  { track: RALLY_FINALE },
  ...EVENT_COURSES,
] as const

// Provisional single-lap Arcade targets; recalibrate with 60 Hz physical runs.
export const OFFICIAL_TIME_TARGETS = [
  { gold: 27, silver: 32, bronze: 38 },
  { gold: 27, silver: 32, bronze: 38 },
  { gold: 27, silver: 32, bronze: 38 },
  { gold: 27, silver: 32, bronze: 38 },
] as const
