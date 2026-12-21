import type { KeyValueStore } from '@/application/ports/storage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'

const FORMAT = /^[a-f0-9]{32}$/
const RANDOM_BYTES = 16
const HEX_RADIX = 16
const HEX_DIGITS_PER_BYTE = 2
const CREATION_ROUTES = new Set(['auth/exchange', 'auth/email/verify', 'session/guest', 'session/guest/link', 'session'])

/** An installation hint for abuse controls. It is public, resettable and spoofable. */
export function installationId(storage: KeyValueStore, random: Crypto | undefined = globalThis.crypto): string | undefined {
  try {
    const stored = storage.get(STORAGE_KEYS.installationId)
    if (stored && FORMAT.test(stored)) return stored
    if (!random?.getRandomValues) return undefined
    const bytes = random.getRandomValues(new Uint8Array(RANDOM_BYTES))
    const id = Array.from(bytes, byte => byte.toString(HEX_RADIX).padStart(HEX_DIGITS_PER_BYTE, '0')).join('')
    if (!storage.set(STORAGE_KEYS.installationId, id)) return undefined
    // Read back the stored value so a failed or competing write cannot produce a transient ID.
    const persisted = storage.get(STORAGE_KEYS.installationId)
    return persisted && FORMAT.test(persisted) ? persisted : undefined
  } catch {
    // Storage or secure randomness can be unavailable in restricted environments.
    return undefined
  }
}

export function withInstallationHint(fetcher: typeof fetch, storage: KeyValueStore, baseUrl: string): typeof fetch {
  const prefix = `${baseUrl}/trackforge/`
  return (input, init) => {
    if (typeof input !== 'string' || !input.startsWith(prefix)) return fetcher(input, init)
    const route = input.slice(prefix.length).split('?')[0] ?? ''
    const headers = new Headers(init?.headers)
    const bearer = /^Bearer (.+)$/.exec(headers.get('Authorization') ?? '')?.[1]
    const legacy = bearer !== undefined && !bearer.startsWith('tf1a.')
    if (!CREATION_ROUTES.has(route) && !legacy) return fetcher(input, init)
    const id = installationId(storage)
    if (!id) return fetcher(input, init)
    headers.set('X-TrackForge-Installation', id)
    return fetcher(input, { ...init, headers, redirect: 'error' })
  }
}
