import { DIALOGUE_RESTORE_MS } from '@/application/homeDialogue'
import type { KeyValueStore } from '@/application/ports/storage'
import { decodeRacerPersonalityRecord } from '@/domain/contentStudio/racerPersonality'
import { defaultPersonality } from '@/domain/dialogue/identity'
import { TRACKFORGE_API_BASE } from './apiBase'
import { STORAGE_KEYS } from './storage/storageKeys'

export function createPersonalityReader(storage: KeyValueStore, transport: typeof fetch = fetch) {
  return async (id: string) => {
    const key = `${STORAGE_KEYS.racerPersonality}:${id}`
    const defaults = defaultPersonality(id)
    if (navigator.onLine) {
      try {
        const response = await transport(`${TRACKFORGE_API_BASE}/trackforge/racer-personality/${encodeURIComponent(id)}`, {
          credentials: 'omit', signal: AbortSignal.timeout(DIALOGUE_RESTORE_MS),
        })
        if (!response.ok) throw new Error('Could not read racer personality.')
        const record = decodeRacerPersonalityRecord(await response.json())
        if (record.id !== id) throw new Error('Unexpected racer identity.')
        if (!storage.set(key, JSON.stringify(record))) console.warn('Could not cache racer voice.')
        return record.personality ?? defaults
      } catch {
        console.warn('Racer voice unavailable. Using saved personality.')
      }
    }
    try {
      const raw = storage.get(key)
      const saved = raw && decodeRacerPersonalityRecord(JSON.parse(raw))
      return saved && saved.id === id ? saved.personality ?? defaults : defaults
    } catch {
      console.warn('Invalid cached racer personality.')
      return defaults
    }
  }
}
