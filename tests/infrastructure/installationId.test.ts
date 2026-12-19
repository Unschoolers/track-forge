import { expect, it, vi } from 'vitest'
import { installationId, withInstallationHint } from '@/infrastructure/auth/installationId'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import type { KeyValueStore } from '@/application/ports/storage'

function fixture() {
  const values = new Map<string, string>()
  const storage: KeyValueStore = {
    get: key => values.get(key) ?? null,
    set: (key, value) => { values.set(key, value); return true },
    remove: key => values.delete(key),
  }
  const random = { getRandomValues: vi.fn((bytes: Uint8Array) => bytes.fill(0xab)) } as unknown as Crypto
  return { values, storage, random }
}

it('persists one random installation hint across clients and account changes', () => {
  const { values, storage, random } = fixture()
  const id = installationId(storage, random)
  expect(id).toBe('ab'.repeat(16))
  expect(values.get(STORAGE_KEYS.installationId)).toBe(id)
  expect(installationId(storage, random)).toBe(id)
  expect(random.getRandomValues).toHaveBeenCalledTimes(1)
})

it('replaces malformed stored values and omits an unpersisted hint', () => {
  const { values, storage, random } = fixture()
  values.set(STORAGE_KEYS.installationId, 'invalid')
  expect(installationId(storage, random)).toBe('ab'.repeat(16))
  values.clear()
  storage.set = () => false
  expect(installationId(storage, random)).toBeUndefined()
  expect(values.size).toBe(0)
})

it('does not create an identifier without secure randomness', () => {
  const { storage } = fixture()
  expect(installationId(storage, {} as Crypto)).toBeUndefined()
})

it('omits the hint when the storage adapter throws', () => {
  const { storage, random } = fixture()
  storage.get = () => { throw new Error('Storage unavailable') }
  expect(installationId(storage, random)).toBeUndefined()
})

it('sends the hint only to the API on creation and legacy bearer requests', async () => {
  const { values, storage } = fixture()
  const id = 'c'.repeat(32)
  values.set(STORAGE_KEYS.installationId, id)
  const fetcher = vi.fn<typeof fetch>(async () => new Response(null, { status: 204 }))
  const base = 'https://game.example/api'
  const fetchWithHint = withInstallationHint(fetcher, storage, base)
  await fetchWithHint(`${base}/trackforge/auth/exchange`, { method: 'POST', headers: { Authorization: 'Bearer google' } })
  await fetchWithHint(`${base}/trackforge/session/guest`, { method: 'POST' })
  await fetchWithHint(`${base}/trackforge/session/guest/link`, { method: 'POST', headers: { Authorization: 'Bearer tf1a.token' } })
  await fetchWithHint(`${base}/trackforge/session`, { headers: { Authorization: 'Bearer google' } })
  await fetchWithHint(`${base}/trackforge/inventory`, { headers: { Authorization: 'Bearer google' } })
  await fetchWithHint(`${base}/trackforge/auth/refresh`, { method: 'POST' })
  await fetchWithHint('https://other.example/trackforge/session', { headers: { Authorization: 'Bearer google' } })
  for (const [, init] of fetcher.mock.calls.slice(0, 5)) {
    expect(new Headers(init?.headers).get('X-TrackForge-Installation')).toBe(id)
    expect(init?.redirect).toBe('error')
  }
  for (const [, init] of fetcher.mock.calls.slice(5)) {
    expect(new Headers(init?.headers).has('X-TrackForge-Installation')).toBe(false)
  }
  expect(new Headers(fetcher.mock.calls[2]?.[1]?.headers).get('Authorization')).toBe('Bearer tf1a.token')
})
