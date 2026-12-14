import type { Track } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { cupCourseRaceRevision, freezeCupCourse, isRemoteCupCourseId, MAX_CUP_COURSE_BYTES, type RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { personalHash } from '@/application/progression/cloudProgressWire'

type DownloadCourse = (week: number, revision: string, trackId: string, signal?: AbortSignal) => Promise<RemoteCupCourse>

/** A bounded cache of validated immutable courses, separate from the editable
 * track library. The caller must resolve the current manifest before use. */
export class RemoteCupCourseCache {
  private readonly entries = new Map<string, Track>()
  constructor(private readonly download: DownloadCourse) {}

  async load(configuration: WeeklyCupConfiguration, trackId: string, signal?: AbortSignal): Promise<Track> {
    signal?.throwIfAborted()
    if (configuration.source !== 'published' || !isRemoteCupCourseId(trackId) ||
        !configuration.snapshot.trackIds.includes(trackId)) throw new Error('Course is not in the published Cup.')
    const cached = this.entries.get(trackId)
    if (cached) return cached
    const course = await this.download(configuration.snapshot.week, configuration.revision, trackId, signal)
    const track = await validatedCourse(course, trackId)
    signal?.throwIfAborted()
    this.entries.set(trackId, track)
    if (this.entries.size > 6) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
    return track
  }
}

export async function validatedCourse(course: RemoteCupCourse, id: string): Promise<Track> {
  if (course.trackId !== id || new TextEncoder().encode(course.content).byteLength > MAX_CUP_COURSE_BYTES ||
      await personalHash(course.content) !== course.contentDigest) throw new Error('Cup course integrity check failed.')
  const track = decodeTrack(JSON.parse(course.content) as unknown, 0)
  if (!track || track.id !== id || track.origin !== 'seeded' ||
      track.raceRevision !== cupCourseRaceRevision(id) || track.version !== 8) throw new Error('Invalid frozen Cup course.')
  return freezeCupCourse(track, id)
}
