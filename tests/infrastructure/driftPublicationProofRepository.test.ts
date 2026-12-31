import { expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { DEFAULT_DRIFT_BUILD } from '@/domain/race/driftBuild'
import { sprint } from '@/domain/race/driftLayouts'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { trackFromDriftLayout } from '@/domain/track/driftTrack'
import { BrowserDriftPublicationProofRepository } from '@/infrastructure/storage/driftPublicationProofRepository'

it('retains the most recent tape for the owning account and exact course rules', () => {
  const values = new Map<string, string>()
  let canWrite = true
  const storage = { get: (key: string) => values.get(key) ?? null,
    set: (key: string, value: string) => { if (!canWrite) return false; values.set(key, value); return true },
    remove: (key: string) => values.delete(key) }
  const repository = new BrowserDriftPublicationProofRepository(storage)
  const track = { ...trackFromDriftLayout(sprint, 'Saved Drift'), id: asTrackId('proof-example') }
  const proof: DriftPublicationProof = { version: 1, car: 'blue', build: DEFAULT_DRIFT_BUILD, controls: [[640, 0, 1, 0, 0]] }
  repository.save('owner', track, proof)
  expect(new BrowserDriftPublicationProofRepository(storage).load('owner', track)).toEqual(proof)
  expect(repository.load('another-owner', track)).toBeUndefined()
  expect(repository.load('owner', { ...track, id: asTrackId('another-track') })).toBeUndefined()
  expect(repository.load('owner', { ...track, drift: { seconds: sprint.seconds + 1, laps: sprint.laps } })).toBeUndefined()

  const newer: DriftPublicationProof = { ...proof, car: 'red' }
  canWrite = false
  expect(() => repository.save('owner', track, newer)).toThrow('Could not save Drift run')
  expect(repository.load('owner', track)).toEqual(proof)
  canWrite = true
  repository.save('owner', track, newer)
  expect(repository.load('owner', track)).toEqual(newer)
  repository.remove('owner', track.id)
  expect(repository.load('owner', track)).toBeUndefined()
})
