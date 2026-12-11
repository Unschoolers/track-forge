import { expect, it } from 'vitest'
import type { Container } from '@azure/cosmos'
import { createSyncStore } from '../personalSyncStore.js'
import { archiveOperations } from './retireTrackArchives.js'
import { receivedReplayId } from '../receivedReplay.js'
import { digest } from '../trackBackup.js'

const store = createSyncStore({} as Container, '111', 'track')
const base = { sourceId: 'source', sourceEtag: 'source-etag', archiveId: 'archive', archiveEtag: 'archive-etag' }

it('atomically fences a migrated source, stores its exact replay and deletes the legacy archive', () => {
  const messageId = '1796688000000:' + 'a'.repeat(64)
  const content = 'signed replay'
  const operations = archiveOperations(store, { ...base, outcome: 'migrated', replay: { messageId, content }, createReplay: true,
    target: { id: 'target', etag: 'target-etag', hash: 'target-hash' } })
  expect(operations).toMatchObject([
    { operationType: 'Patch', id: 'target', ifMatch: 'target-etag' },
    { operationType: 'Create', resourceBody: { id: receivedReplayId(messageId), userId: '111', trackId: store.partition, messageId, hash: digest(content) } },
    { operationType: 'Patch', id: 'source', ifMatch: 'source-etag', resourceBody: { operations: [
      { path: '/retirementMigrated', value: true }, { path: '/retirementReplay', value: { messageId, hash: digest(content) } },
    ] } },
    { operationType: 'Patch', id: 'archive', ifMatch: 'archive-etag' },
    { operationType: 'Delete', id: 'archive' },
  ])
})

it('discards a deterministically invalid archive without removing its retired-ID fence', () => {
  expect(archiveOperations(store, { ...base, outcome: 'invalid' })).toMatchObject([
    { operationType: 'Patch', id: 'source', ifMatch: 'source-etag', resourceBody: { operations: [{ path: '/retirementMigrated', value: true }] } },
    { operationType: 'Patch', id: 'archive', ifMatch: 'archive-etag' },
    { operationType: 'Delete', id: 'archive' },
  ])
})
