import type { Track } from '@/domain/model'
import { decodeTrack } from '@/domain/track/trackCodec'
import { cupCourseRaceRevision, freezeCupCourse, isRemoteCupCourseId, MAX_CUP_COURSE_BYTES, type RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import { personalHash } from '@/application/progression/cloudProgressWire'

type DownloadCourse = (week: number, revision: string, trackId: string, signal?: AbortSignal) => Promise<RemoteCupCourse>

interface PendingCourse {
  readonly controller: AbortController
  readonly request: Promise<Track>
  readers: number
}

/** A bounded cache of validated immutable courses, separate from the editable
 * track library. The caller must resolve the current manifest before use. */
export class RemoteCupCourseCache {
  private readonly entries = new Map<string, Track>()
  private readonly pending = new Map<string, PendingCourse>()

  constructor(private readonly download: DownloadCourse) {}

  async load(configuration: WeeklyCupConfiguration, trackId: string, signal?: AbortSignal): Promise<Track> {
    signal?.throwIfAborted()
    if (configuration.source !== 'published' || !isRemoteCupCourseId(trackId) ||
        !configuration.snapshot.trackIds.includes(trackId)) throw new Error('Course is not in the published Cup.')
    const { week } = configuration.snapshot
    const key = JSON.stringify([week, configuration.revision, trackId])
    const cached = this.entries.get(key)
    if (cached) return cached
    const flight = this.pending.get(key) ?? this.begin(key, configuration, trackId)
    flight.readers++
    if (!signal) return flight.request
    return new Promise<Track>((resolve, reject) => {
      const cancel = () => {
        reject(signal.reason)
        if (--flight.readers === 0 && this.pending.get(key) === flight) {
          this.pending.delete(key)
          flight.controller.abort()
        }
      }
      signal.addEventListener('abort', cancel, { once: true })
      void flight.request.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
      if (signal.aborted) cancel()
    })
  }

  private begin(key: string, configuration: WeeklyCupConfiguration, trackId: string): PendingCourse {
    const controller = new AbortController()
    const request = this.fetchCourse(configuration, trackId, controller.signal).then(track => {
      controller.signal.throwIfAborted()
      this.remember(key, track)
      return track
    }).finally(() => {
      if (this.pending.get(key)?.controller === controller) this.pending.delete(key)
    })
    const flight = { controller, request, readers: 0 }
    this.pending.set(key, flight)
    return flight
  }

  private async fetchCourse(configuration: WeeklyCupConfiguration, trackId: string, signal: AbortSignal): Promise<Track> {
    const course = await this.download(configuration.snapshot.week, configuration.revision, trackId, signal)
    signal.throwIfAborted()
    return validatedCourse(course, trackId)
  }

  private remember(key: string, track: Track): void {
    this.entries.set(key, track)
    if (this.entries.size > 6) {
      const oldest = this.entries.keys().next().value
      if (oldest !== undefined) this.entries.delete(oldest)
    }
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
