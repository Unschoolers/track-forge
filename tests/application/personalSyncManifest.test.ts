import { expect, it, vi } from 'vitest'
import { createPersonalSyncDiagnostics } from '@/application/progression/personalSyncDiagnostics'
import { openPersonalSyncManifest } from '@/application/progression/personalSyncManifest'

const owner = 'player'
const key = `trackforge-personal-sync-manifest-v1:${owner}`
const hash = 'a'.repeat(64)

function storageFixture(raw: string | null) {
  const values = new Map<string, string>()
  if (raw !== null) values.set(key, raw)
  return {
    get: (id: string) => values.get(id) ?? null,
    set: vi.fn((id: string, value: string) => { values.set(id, value); return true }),
    remove: (id: string) => values.delete(id),
  }
}

it('reconciles only an authoritative matching pending hash from a legacy manifest', () => {
  const storage = storageFixture(JSON.stringify({ seen: [], tracks: {}, pendingTracks: { circuit: hash } }))
  const diagnostics = createPersonalSyncDiagnostics(false, false)
  const manifest = openPersonalSyncManifest(storage, owner, diagnostics, () => undefined)
  manifest.reconcilePending('track', new Map([['circuit', { id: 'v1', key: 'circuit', hash: 'b'.repeat(64), createdAt: 1 }]]))
  expect(manifest.pending.track.get('circuit')).toBe(hash)
  expect(storage.set).not.toHaveBeenCalled()
  manifest.reconcilePending('track', new Map([['circuit', { id: 'v2', key: 'circuit', hash, createdAt: 2 }]]))
  expect(manifest.pending.track.size).toBe(0)
  expect(manifest.baseline.get('circuit')).toBe(hash)
  expect(JSON.parse(storage.get(key) ?? '{}')).toMatchObject({
    tracks: { circuit: hash }, pendingTracks: {}, pendingWrites: { track: {}, score: {}, ghost: {} },
  })
  expect(diagnostics.checkpointWrites).toBe(1)
})

it('never persists a checkpoint after the account or screen fence fails', () => {
  const storage = storageFixture(null)
  const diagnostics = createPersonalSyncDiagnostics(false, false)
  const check = () => { throw new Error('Account changed') }
  const manifest = openPersonalSyncManifest(storage, owner, diagnostics, check)
  manifest.pending.track.set('circuit', hash)
  expect(manifest.checkpoint).toThrow('Account changed')
  expect(storage.set).not.toHaveBeenCalled()
  expect(diagnostics.checkpointWrites).toBe(0)
})

it('does not start a fresh manifest when pending writes could not be read', () => {
  const storage = { ...storageFixture(null), getChecked: () => ({ ok: false as const }) }
  expect(() => openPersonalSyncManifest(storage, owner, createPersonalSyncDiagnostics(false, false), () => undefined))
    .toThrow(/read sync checkpoint/i)
  expect(storage.set).not.toHaveBeenCalled()
})
