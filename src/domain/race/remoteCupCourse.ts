import { asTrackId, type Track } from '../model.js'

export const MAX_CUP_COURSE_BYTES = 1_500_000
const prefix = 'official-event-'
export function isRemoteCupCourseId(value: unknown): value is string {
  return typeof value === 'string' && /^official-event-[a-f0-9]{64}$/.test(value)
}

/** Preserve the draft's source digest identity and assign a stable numeric replay revision. */
export function cupCourseRaceRevision(id: string): number {
  if (!isRemoteCupCourseId(id)) throw new Error('Invalid remote Cup course ID.')
  return Number.parseInt(id.slice(prefix.length, prefix.length + 12), 16)
}

/** Only public course fields survive the signed/private import boundary.
 * The original export and embedded creator replay stay in private staging. */
export function freezeCupCourse(track: Track, id: string): Track {
  const { name, points, routeKind, trees, terrain, start, recoveryCheckpoints,
    autoCheckpoints, lighting, environmentId, scenery, creator, splits } = track
  return { id: asTrackId(id), name, version: 8, points, trees, terrain, lighting,
    ...(routeKind === undefined ? {} : { routeKind }),
    ...(start === undefined ? {} : { start }),
    ...(splits?.length ? { splits } : {}),
    ...(recoveryCheckpoints === undefined ? {} : { recoveryCheckpoints }),
    ...(autoCheckpoints === undefined ? {} : { autoCheckpoints }),
    ...(environmentId === undefined ? {} : { environmentId }),
    ...(scenery === undefined ? {} : { scenery }),
    ...(creator === undefined ? {} : { creator }),
    origin: 'seeded', createdAt: 0, updatedAt: 0, raceRevision: cupCourseRaceRevision(id) }
}

export interface RemoteCupCourse {
  readonly trackId: string
  readonly content: string
  readonly contentDigest: string
}

export function decodeRemoteCupCourse(value: unknown): RemoteCupCourse | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const row = value as Record<string, unknown>
  if (!isRemoteCupCourseId(row.trackId) || typeof row.content !== 'string' || !row.content ||
      row.content.length > MAX_CUP_COURSE_BYTES || typeof row.contentDigest !== 'string' ||
      !/^[a-f0-9]{64}$/.test(row.contentDigest)) return undefined
  return { trackId: row.trackId, content: row.content, contentDigest: row.contentDigest }
}
