import { describe, expect, it } from 'vitest'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import { createTrackSigningKey, serializeSignedTrack } from '@/application/library/trackSignature'
import { packTrack, TrackReceiver } from '@/application/multiplayer/trackTransfer'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { BrowserTrackRepository } from '@/infrastructure/storage/trackRepository'
import { memoryStorage } from '../fixtures/scenarioMemoryStorage'

const terrain = {
  cellSize: 32,
  cells: [
    { column: 0, row: 0, kind: 'hill' as const },
    { column: 1, row: 0, kind: 'hill' as const, level: 2 as const },
    { column: 2, row: 0, kind: 'water' as const },
  ],
}
const track = { ...createStarterTrack(asTrackId('height-roundtrip'), 1), terrain }

describe('level 2 terrain persistence and sharing', () => {
  it('survives a save and reload with legacy hill and water cells intact', () => {
    const store = memoryStorage()
    expect(new BrowserTrackRepository(store).save(track)).toBe(true)
    expect(new BrowserTrackRepository(store).find(track.id)?.terrain).toEqual(terrain)
  })

  it('round-trips signed level-2 tracks without invalidating the signature', async () => {
    const signed = await serializeSignedTrack(track, createTrackSigningKey)
    expect(JSON.parse(signed).formatVersion).toBe(6)
    const imported = await parseSharedTrackImport(signed)
    expect(imported.ok).toBe(true)
    if (!imported.ok) throw new Error(imported.message)
    expect(imported.track.terrain).toEqual(terrain)
    expect(imported.signedSource).toBe(signed)
  })

  it('preserves level 2 through compressed Nearby race staging', async () => {
    const receiver = new TrackReceiver()
    let received = null
    for (const packet of await packTrack(track)) {
      received = await receiver.receive(new Uint8Array(packet))
    }
    expect(received?.terrain).toEqual(terrain)
  })
})
