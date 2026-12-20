import type { AssetRef } from '@/domain/contentStudio/cardBackground'
import type { StudioRarity } from '@/domain/contentStudio/catalog'
import { decodeRacerScenes, type CardScene, type RacerScenes } from '@/domain/contentStudio/cardScenes'
import { TRACKFORGE_API_BASE } from './apiBase'

const TIMEOUT_MS = 5000

/** One public manifest per released racer revision, shared across open tiles. HTTP caches immutable successes. */
export function createRacerSceneReader(transport: typeof fetch) {
  const pending = new Map<string, Promise<RacerScenes>>()
  async function load(url: string) {
    const response = await transport(url, { credentials: 'omit', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (!response.ok) throw new Error(`Cup scene unavailable (${response.status}).`)
    return decodeRacerScenes(await response.json())
  }
  return async (ref: AssetRef, rarity: StudioRarity): Promise<CardScene> => {
    const url = `${TRACKFORGE_API_BASE}/trackforge/racer-art/${encodeURIComponent(ref.id)}/${encodeURIComponent(ref.revision)}/scenes`
    let request = pending.get(url)
    if (!request) {
      request = load(url).finally(() => { pending.delete(url) })
      pending.set(url, request)
    }
    return (await request)[rarity] ?? {}
  }
}

export const readRacerScene = createRacerSceneReader((url, init) => fetch(url, init))
