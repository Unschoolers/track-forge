import type { KeyValueStore } from '@/application/ports/storage'
import { decodeWeeklyCupConfiguration, type WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'

const CACHE_KEY = 'trackforge-weekly-cup-menu-v1'

export function activeWeeklyCup(configuration: WeeklyCupConfiguration, now: number): boolean {
  const window = configuration.effectiveWindow ?? configuration.snapshot
  return now >= window.startsAt && now < window.endsAt
}

export function sameWeeklyCup(before: WeeklyCupConfiguration, after: WeeklyCupConfiguration): boolean {
  return before.snapshot.week === after.snapshot.week && before.revision === after.revision
}

/** Only the last displayed manifest is persisted; never a race authorization or a player rank. */
export class WeeklyCupMenuCache {
  constructor(private readonly storage: KeyValueStore | undefined) {}

  read(owner: string, now: number): WeeklyCupConfiguration | undefined {
    const raw = this.storage?.get(CACHE_KEY)
    if (!raw) return undefined
    try {
      const value: unknown = JSON.parse(raw)
      if (!value || typeof value !== 'object' || !('owner' in value) || value.owner !== owner ||
          !('configuration' in value)) { this.clear(); return undefined }
      const configuration = decodeWeeklyCupConfiguration(value.configuration)
      if (configuration && activeWeeklyCup(configuration, now)) return configuration
      this.clear()
      return undefined
    } catch (error) {
      console.warn('Invalid cached Weekly Cup manifest.', error)
      this.clear()
      return undefined
    }
  }

  clear(): void {
    if (this.storage && !this.storage.remove(CACHE_KEY)) console.warn('Could not clear the Weekly Cup manifest cache.')
  }

  write(owner: string, configuration: WeeklyCupConfiguration): void {
    if (this.storage && !this.storage.set(CACHE_KEY, JSON.stringify({ owner, configuration })))
      console.warn('Could not cache the Weekly Cup manifest.')
  }
}
