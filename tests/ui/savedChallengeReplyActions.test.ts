import { expect, it, vi } from 'vitest'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import type { SavedChallengeReply, SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import { hasPendingUpdateWrites } from '@/application/updates/updatePersistenceGate'
import { SavedReplyDraft, discardFailedPendingReplySaves, retryPendingReplySaves, savedReplyAction, savedReplyDrafts, stageSavedReply } from '@/ui/components/savedChallengeReplyActions'

function memoryStore() {
  const rows = new Map<string, SavedChallengeReply>()
  const store: SavedChallengeReplyStore = {
    put: async row => { rows.set(row.operationId, row) },
    list: async owner => [...rows.values()].filter(row => row.owner === owner),
    remove: async id => { rows.delete(id) },
  }
  return { rows, store }
}
const row = (): SavedChallengeReply => ({ version: 1, owner: 'owner', messageId: 'message', content: 'signed',
  operationId: '00000000-0000-4000-8000-000000000001', policyVersion: COMMUNITY_POLICY_VERSION })

it('persists a draft before explicit send, keeps the exact intent after failure, and retries for its owner', async () => {
  const { store, rows } = memoryStore()
  const draft = stageSavedReply(store, 'owner', async () => row())
  await draft.save()
  expect(rows.get(row().operationId)?.reaction).toBeUndefined()
  const send = vi.fn().mockRejectedValueOnce(new Error('426')).mockResolvedValueOnce(undefined)
  const cloud = { snapshot: () => ({ userId: 'owner' }), replyTrackChallenge: send } as unknown as CloudProgressPort
  const action = savedReplyAction(draft, cloud, () => true, () => ['skull'])
  action.reaction = 'skull'
  await action.send()
  expect(action.status).toBe('failed')
  expect(rows.get(row().operationId)).toEqual({ ...row(), reaction: 'skull' })
  expect(send).toHaveBeenCalledTimes(1)
  expect(await savedReplyDrafts(store, 'other')).toHaveLength(0)
  const restored = (await savedReplyDrafts(store, 'owner'))[0]
  if (!restored) throw new Error('Missing saved reply')
  const retry = savedReplyAction(restored, cloud, () => true, () => ['skull'])
  expect(retry.reaction).toBe('skull')
  await retry.send()
  expect(retry.status).toBe('sent')
  expect(send).toHaveBeenNthCalledWith(2, 'message', 'signed', 'skull', undefined,
    { operationId: row().operationId, policyVersion: COMMUNITY_POLICY_VERSION })
  expect(rows.size).toBe(0)
})

it('holds the update gate after a failed write until the saved payload is committed', async () => {
  const { store } = memoryStore()
  const put = vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('quota'))
  const draft = stageSavedReply(store, 'owner', async () => row())
  await expect(draft.save()).rejects.toThrow('quota')
  expect(hasPendingUpdateWrites()).toBe(true)
  await draft.save()
  expect(put).toHaveBeenCalledTimes(2)
  expect(hasPendingUpdateWrites()).toBe(false)
})


it('retries failed saves for a different account without transmitting its ghost', async () => {
  const { store, rows } = memoryStore()
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('storage blocked'))
  const draft = stageSavedReply(store, 'old-owner', async () => ({ ...row(), owner: 'old-owner' }))
  await expect(draft.save()).rejects.toThrow('storage blocked')
  expect(hasPendingUpdateWrites()).toBe(true)
  await retryPendingReplySaves()
  expect(rows.get(row().operationId)?.owner).toBe('old-owner')
  expect(hasPendingUpdateWrites()).toBe(false)
})

it('renews consent and policy on a restored intent without changing its operation or payload', async () => {
  const { store, rows } = memoryStore()
  const old = { ...row(), policyVersion: 'old-policy', reaction: 'skull' as const }
  rows.set(old.operationId, old)
  const draft = new SavedReplyDraft(store, old.owner, async () => old, old)
  const accept = vi.fn(async () => {})
  const send = vi.fn(async () => {})
  const cloud = { snapshot: () => ({ userId: 'owner', progress: { driverProgress: {} } }),
    acceptCommunityPolicy: accept, replyTrackChallenge: send } as unknown as CloudProgressPort
  const action = savedReplyAction(draft, cloud, () => true, () => ['skull'])
  expect(send).not.toHaveBeenCalled()
  await action.send()
  expect(accept).toHaveBeenCalledOnce()
  expect(send).toHaveBeenCalledExactlyOnceWith(old.messageId, old.content, old.reaction, undefined,
    { operationId: old.operationId, policyVersion: COMMUNITY_POLICY_VERSION })
  expect(rows.size).toBe(0)
})


it('registers a rehydrated intent after a failed write so device-wide retry releases the gate', async () => {
  const { store, rows } = memoryStore()
  const saved = { ...row(), reaction: 'skull' as const }
  rows.set(saved.operationId, saved)
  const draft = new SavedReplyDraft(store, saved.owner, async () => saved, saved)
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('storage blocked'))
  const send = vi.fn(async () => {})
  const cloud = { snapshot: () => ({ userId: 'owner' }), replyTrackChallenge: send } as unknown as CloudProgressPort
  const action = savedReplyAction(draft, cloud, () => true, () => ['skull'])
  await action.send()
  expect(send).not.toHaveBeenCalled()
  expect(hasPendingUpdateWrites()).toBe(true)
  await retryPendingReplySaves()
  expect(hasPendingUpdateWrites()).toBe(false)
  expect(rows.get(saved.operationId)).toEqual(saved)
  expect(send).not.toHaveBeenCalled()
})

it('allows an explicit discard of an unsaved draft and releases its update hold', async () => {
  const { store, rows } = memoryStore()
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('storage blocked'))
  const remove = vi.spyOn(store, 'remove').mockRejectedValue(new Error('database unavailable'))
  const draft = stageSavedReply(store, 'discard-owner', async () => ({ ...row(), owner: 'discard-owner' }))
  await expect(draft.save()).rejects.toThrow('storage blocked')
  expect(hasPendingUpdateWrites()).toBe(true)
  await draft.discard()
  expect(remove).not.toHaveBeenCalled()
  expect(hasPendingUpdateWrites()).toBe(false)
  expect(rows.size).toBe(0)
})


it('abandons failed in-memory changes while preserving previously committed results', async () => {
  const { store, rows } = memoryStore()
  const saved = { ...row(), operationId: 'persisted', owner: 'other-owner' }
  rows.set(saved.operationId, saved)
  rows.set('preserved', { ...row(), operationId: 'preserved' })
  const draft = new SavedReplyDraft(store, saved.owner, async () => saved, saved)
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('write blocked'))
  const remove = vi.spyOn(store, 'remove').mockRejectedValue(new Error('delete blocked'))
  await expect(draft.save()).rejects.toThrow('write blocked')
  expect(hasPendingUpdateWrites()).toBe(true)
  await discardFailedPendingReplySaves()
  expect(remove).not.toHaveBeenCalled()
  expect(rows.get(saved.operationId)).toEqual(saved)
  expect(rows.has('preserved')).toBe(true)
  expect(hasPendingUpdateWrites()).toBe(false)
  await expect(draft.retry()).rejects.toThrow('discarded')
  expect(hasPendingUpdateWrites()).toBe(false)
})

it('keeps the update hold if explicit Inbox deletion of a committed result fails', async () => {
  const { store, rows } = memoryStore()
  const saved = { ...row(), operationId: 'persisted' }
  rows.set(saved.operationId, saved)
  const draft = new SavedReplyDraft(store, saved.owner, async () => saved, saved)
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('write blocked'))
  vi.spyOn(store, 'remove').mockRejectedValueOnce(new Error('delete blocked'))
  await expect(draft.save()).rejects.toThrow('write blocked')
  await expect(draft.discard()).rejects.toThrow('delete blocked')
  expect(rows.has(saved.operationId)).toBe(true)
  expect(hasPendingUpdateWrites()).toBe(true)
  await draft.discard()
  expect(rows.has(saved.operationId)).toBe(false)
  expect(hasPendingUpdateWrites()).toBe(false)
})

it('does not abandon a retry while its local write is still in progress', async () => {
  const { store } = memoryStore()
  let finish: (() => void) | undefined
  vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('write blocked'))
    .mockImplementationOnce(() => new Promise<void>(resolve => { finish = resolve }))
  const draft = stageSavedReply(store, 'owner', async () => row())
  await expect(draft.save()).rejects.toThrow('write blocked')
  const retry = draft.retry()
  await discardFailedPendingReplySaves()
  expect(hasPendingUpdateWrites()).toBe(true)
  if (!finish) throw new Error('Retry did not begin')
  finish()
  await retry
  expect(hasPendingUpdateWrites()).toBe(false)
})
