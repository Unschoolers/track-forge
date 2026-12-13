import { expect, it, vi } from 'vitest'
import { completeInbox } from '@/application/progression/completeInbox'
import type { InboxMessage, InboxPage } from '@/domain/progression/inbox'

const now = 1_800_000_000_000
const quest: InboxMessage = { id: now + ':' + 'd'.repeat(64), createdAt: now, readAt: null,
  event: { kind: 'quest-reward', receiptId: 'paint:quest:daily:123:finish', paintCans: 5 } }
function gift(hash: string, readAt: number | null, claimed = false): InboxMessage {
  return { ...quest, id: now + ':' + hash.repeat(64), readAt,
    event: { kind: 'admin-announcement', announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307',
      title: 'Gift', body: 'Enjoy', sprayCans: 10, claimed } }
}

it('reads every page, claims unread and already-read gifts, and never regrants credited rewards', async () => {
  const unreadGift = gift('c', null)
  const readGift = gift('b', now)
  const claimedGift = gift('a', null, true)
  const list = vi.fn<(before: string | undefined, signal: AbortSignal) => Promise<InboxPage>>()
    .mockResolvedValueOnce({ items: [quest, unreadGift], unread: 3, nextBefore: unreadGift.id })
    .mockResolvedValueOnce({ items: [readGift, claimedGift], unread: 1 })
  const claim = vi.fn(async (_id: string, _signal: AbortSignal) => undefined)
  const read = vi.fn(async (_id: string, _signal: AbortSignal) => undefined)
  const signal = new AbortController().signal
  await completeInbox({ list, claim, read, current: () => true }, signal)
  expect(list.mock.calls).toEqual([[undefined, signal], [unreadGift.id, signal]])
  expect(claim.mock.calls).toEqual([[unreadGift.id, signal], [readGift.id, signal]])
  expect(read.mock.calls).toEqual([[quest.id, signal], [unreadGift.id, signal], [claimedGift.id, signal]])
  expect(claim.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[1] ?? 0)
})

it('leaves a failed gift unread and allows explicit retry with the same ID', async () => {
  const pending = gift('a', null)
  const list = vi.fn(async () => ({ items: [pending], unread: 1 }))
  const claim = vi.fn().mockRejectedValueOnce(new Error('Network unavailable')).mockResolvedValueOnce(undefined)
  const read = vi.fn(async () => undefined)
  const signal = new AbortController().signal
  const access = { list, claim, read, current: () => true }
  await expect(completeInbox(access, signal)).rejects.toThrow('Network unavailable')
  expect(read).not.toHaveBeenCalled()
  await completeInbox(access, signal)
  expect(claim.mock.calls).toEqual([[pending.id, signal], [pending.id, signal]])
  expect(read).toHaveBeenCalledExactlyOnceWith(pending.id, signal)
})

it('stops before any further write when the originating account changes during a claim', async () => {
  let current = true
  const pending = gift('b', null)
  const list = vi.fn(async () => ({ items: [pending, gift('a', null)], unread: 2 }))
  const claim = vi.fn(async () => { current = false; return undefined })
  const read = vi.fn(async () => undefined)
  await expect(completeInbox({ list, claim, read, current: () => current }, new AbortController().signal))
    .rejects.toThrow('Inbox account or screen changed')
  expect(claim).toHaveBeenCalledOnce()
  expect(read).not.toHaveBeenCalled()
})

it('stops an aborted operation before loading another page', async () => {
  const controller = new AbortController()
  const list = vi.fn(async () => ({ items: [quest], unread: 1, nextBefore: quest.id }))
  const read = vi.fn(async () => { controller.abort() })
  await expect(completeInbox({ list, read, current: () => true }, controller.signal)).rejects.toThrow()
  expect(list).toHaveBeenCalledOnce()
})
