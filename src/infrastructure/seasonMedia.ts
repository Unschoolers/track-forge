import { decodeAssetRef, type AssetRef } from '@/domain/contentStudio/cardBackground'
import { isHomeTrack, type HomeTrack } from '@/domain/progression/seasonMedia'
import { TRACKFORGE_API_BASE } from './apiBase'

const TIMEOUT_MS = 5000
const REFRESH_MS = 60_000

export interface SeasonMediaSnapshot {
  readonly id: string | null
  readonly poster: AssetRef | null
  readonly track: HomeTrack
  readonly validForMs: number
}

async function fetchMedia(transport: typeof fetch): Promise<SeasonMediaSnapshot> {
  const response = await transport(`${TRACKFORGE_API_BASE}/trackforge/season-media`, {
    credentials: 'omit', cache: 'no-store', signal: AbortSignal.timeout(TIMEOUT_MS),
  })
  if (!response.ok) throw new Error(`Season media unavailable (${response.status}).`)
  const { id, poster, track, validForMs } = await response.json() as Record<string, unknown>
  if ((id !== null && typeof id !== 'string') || typeof validForMs !== 'number' ||
    !Number.isSafeInteger(validForMs) || validForMs <= 0) throw new Error('Invalid season media.')
  return {
    id, poster: id ? decodeAssetRef(poster) ?? null : null, track: id && isHomeTrack(track) ? track : null,
    validForMs: Math.min(REFRESH_MS, validForMs),
  }
}

/** Share the current release across home music and artwork. Cached reads return only the remaining lifetime. */
export function createSeasonMediaReader(transport: typeof fetch) {
  let pending: Promise<SeasonMediaSnapshot> | undefined
  let cached: SeasonMediaSnapshot | undefined
  let expires = 0
  async function load() {
    try {
      cached = await fetchMedia(transport)
    } catch (error) {
      console.warn('Using default home media.', error)
      cached = { id: null, poster: null, track: null, validForMs: REFRESH_MS }
    }
    expires = Date.now() + cached.validForMs
    return cached
  }
  return () => {
    const remaining = expires - Date.now()
    if (cached && remaining > 0 && remaining <= cached.validForMs) return Promise.resolve({ ...cached, validForMs: remaining })
    pending ??= load().finally(() => { pending = undefined })
    return pending
  }
}

export const readSeasonMedia = createSeasonMediaReader((...args) => fetch(...args))
