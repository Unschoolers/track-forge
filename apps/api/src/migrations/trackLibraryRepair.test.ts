import { expect, it } from 'vitest'
import { chooseTrackRetirements } from './trackLibraryRepair.js'
import type { InspectedCloudTrack } from './trackLibraryScan.js'
import { createSyncStore, currentSyncDocument } from '../personalSyncStore.js'
import { digest } from '../trackBackup.js'
import type { Container } from '@azure/cosmos'

const store = createSyncStore({} as Container, '111', 'track')
function row(key: string, overrides: Partial<InspectedCloudTrack> = {}): InspectedCloudTrack {
  return { imported: true, inbox: 'none', numbered: false, signedFingerprint: 'signed', authoredId: 'original', creatorId: 'author', layoutHash: 'layout',
    row: currentSyncDocument(store, key, '{}', digest('{}')), ...overrides }
}
const ids = (rows: readonly InspectedCloudTrack[], pinned = new Set<string>()) =>
  chooseTrackRetirements(rows, pinned).pairs.map(({ source, target }) => [source.row.key, target.row.key])

it('keeps the owned original and retires signed copies including an earlier pinned canonical', () => {
  const original = row('original', { imported: false, signedFingerprint: undefined })
  expect(ids([row('copy'), original, row('canonical', { inbox: 'canonical' })], new Set(['canonical'])))
    .toEqual([['canonical', 'original'], ['copy', 'original']])
})
it('keeps the marketplace original over numbered copies and does not conflate revisions or authors', () => {
  const marketplace = row('market', { shortCode: 'KRV04' })
  const copy = row('copy', { numbered: true })
  expect(ids([copy, row('other', { signedFingerprint: 'other' }), marketplace])).toEqual([['copy', 'market']])
})
it('preserves distinct marketplace codes and local forks', () => {
  const a = row('a', { shortCode: 'KRV04' }), b = row('b', { shortCode: 'ABCDE' })
  expect(chooseTrackRetirements([a,b], new Set()).blockedCopies).toBe(1)
  expect(ids([row('copy'), row('fork', { imported: false, signedFingerprint: undefined })])).toEqual([])
})
