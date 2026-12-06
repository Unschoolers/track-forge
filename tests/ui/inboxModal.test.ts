// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createInboxModal } from '@/ui/modals/inboxModal'
import { decodeInboxMessage, inboxAction, type InboxMessage, type InboxPage } from '@/domain/progression/inbox'
import { updateInboxShortcut } from '@/ui/screens/homeScreen'

const now = 1_800_000_000_000
const message: InboxMessage = { id: now + ':' + 'a'.repeat(64), createdAt: now, readAt: null,
  event: { kind: 'quest-reward', receiptId: 'paint:quest:daily:123:finish', paintCans: 2 } }

describe('inbox typed events', () => {
  it('rejects unknown event types and derives navigation from validated data', () => {
    expect(decodeInboxMessage({ ...message, event: { kind: 'open-url', url: 'https://example.com' } })).toBeNull()
    expect(decodeInboxMessage(message)).toEqual(message)
    expect(inboxAction(message.event)).toEqual({ kind: 'view-garage' })
  })

  it('renders the unread cap and hides the badge at zero', () => {
    const root = document.createElement('div')
    root.innerHTML = '<button data-action="inbox"></button><span class="inbox-badge"></span>'
    updateInboxShortcut(root, 8)
    expect(root.querySelector('.inbox-badge')?.textContent).toBe('8+')
    expect(root.querySelector('button')?.getAttribute('aria-label')).toBe('Inbox · 8+ unread')
    updateInboxShortcut(root, 0)
    expect(root.querySelector<HTMLElement>('.inbox-badge')?.hidden).toBe(true)
  })

  it('acknowledges a message before opening its contextual destination', async () => {
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [message], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...message, readAt: now + 1 }], unread: 0 })
    const read = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const changed = vi.fn()
    const modal = createInboxModal({ list, read, navigate, changed, current: () => true }, vi.fn())
    await vi.waitFor(() => expect(modal.element.textContent).toContain('2 paint cans'))
    const action = [...modal.element.querySelectorAll('button')].find(button => button.textContent === 'Open Garage')
    expect(action).toBeDefined()
    action?.click()
    await vi.waitFor(() => expect(navigate).toHaveBeenCalledWith({ kind: 'view-garage' }))
    expect(read).toHaveBeenCalledWith(message.id, expect.any(AbortSignal))
    expect(changed).toHaveBeenLastCalledWith(0)
    modal.dispose()
  })

  it('opens the exact private track challenge after acknowledging it, without claiming a gift', async () => {
    const revision = 'b'.repeat(64)
    const challenge: InboxMessage = { ...message, event: { kind: 'track-challenge', sender: 'Racer One', senderKey: 'c'.repeat(64), trackName: 'City Harbor', revision, targetTime: 84.382 } }
    expect(decodeInboxMessage(challenge)).toEqual(challenge)
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [challenge], unread: 1 })
      .mockResolvedValueOnce({ items: [{ ...challenge, readAt: now + 1 }], unread: 0 })
    const read = vi.fn(async () => undefined)
    const openChallenge = vi.fn(async () => undefined)
    const claim = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const modal = createInboxModal({ list, read, openChallenge, claim, navigate, changed: vi.fn(), current: () => true }, vi.fn())
    await vi.waitFor(() => expect(modal.element.textContent).toContain('Try to beat my score!'))
    expect(modal.element.textContent).toContain('City Harbor')
    const action = [...modal.element.querySelectorAll('button')].find(button => button.textContent === 'Race challenge')
    expect(action).toBeDefined()
    action?.click()
    await vi.waitFor(() => expect(openChallenge).toHaveBeenCalledExactlyOnceWith(challenge.id, revision, expect.any(AbortSignal)))
    expect(read).toHaveBeenCalledExactlyOnceWith(challenge.id, expect.any(AbortSignal))
    expect(read.mock.invocationCallOrder[0]).toBeLessThan(openChallenge.mock.invocationCallOrder[0]!)
    expect(claim).not.toHaveBeenCalled()
    expect(navigate).not.toHaveBeenCalled()
    modal.dispose()
  })

  it('accepts a friend request inline without navigating or granting rewards', async () => {
    const relationshipId = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
    const request: InboxMessage = { ...message, event: { kind: 'friend-request', sender: 'MaxRacer', relationshipId } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [request], unread: 1 })
      .mockResolvedValueOnce({ items: [], unread: 0 })
    const resolveFriend = vi.fn(async () => undefined)
    const navigate = vi.fn()
    const claim = vi.fn(async () => undefined)
    const changed = vi.fn()
    const modal = createInboxModal({ list, resolveFriend, navigate, claim, changed, read: vi.fn(), current: () => true }, vi.fn())
    const accept = () => modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-friend-accept-' + relationshipId + '"]')
    await vi.waitFor(() => expect(accept()?.disabled).toBe(false))
    accept()?.click()
    await vi.waitFor(() => expect(changed).toHaveBeenLastCalledWith(0))
    expect(resolveFriend).toHaveBeenCalledExactlyOnceWith(relationshipId, 'accept', expect.any(AbortSignal))
    expect(navigate).not.toHaveBeenCalled()
    expect(claim).not.toHaveBeenCalled()
    expect(accept()).toBeNull()
    modal.dispose()
  })

  it('offers bulk completion even with zero unread when a gift is outstanding', async () => {
    const event = { kind: 'admin-announcement' as const,
      announcementId: 'b4311ce9-984a-4f0a-9158-1e7b91a0b307', title: 'Gift', body: 'Enjoy', sprayCans: 10, claimed: false }
    const gift: InboxMessage = { ...message, readAt: now, event }
    const claimed: InboxMessage = { ...gift, event: { ...event, claimed: true } }
    const list = vi.fn<() => Promise<InboxPage>>()
      .mockResolvedValueOnce({ items: [gift], unread: 0 })
      .mockResolvedValueOnce({ items: [gift], unread: 0 })
      .mockResolvedValueOnce({ items: [claimed], unread: 0 })
    const claim = vi.fn(async () => undefined)
    const read = vi.fn(async () => undefined)
    const changed = vi.fn()
    const modal = createInboxModal({ list, claim, read, changed, navigate: vi.fn(), current: () => true }, vi.fn())
    const all = modal.element.querySelector<HTMLButtonElement>('[data-action="inbox-read-all"]')
    await vi.waitFor(() => expect(all?.disabled).toBe(false))
    all?.click()
    expect(all?.disabled).toBe(true)
    await vi.waitFor(() => expect(modal.element.textContent).toContain('Gift claimed'))
    expect(claim).toHaveBeenCalledExactlyOnceWith(gift.id, expect.any(AbortSignal))
    expect(read).not.toHaveBeenCalled()
    expect(changed).toHaveBeenLastCalledWith(0)
    expect(all?.disabled).toBe(true)
    modal.dispose()
  })

  it('discards late responses after closing', async () => {
    let resolve: (page: InboxPage) => void = () => undefined
    const list = () => new Promise<InboxPage>(done => { resolve = done })
    const changed = vi.fn()
    const modal = createInboxModal({ list, changed, read: vi.fn(), navigate: vi.fn(), current: () => true }, vi.fn())
    modal.dispose()
    resolve({ items: [message], unread: 1 })
    await Promise.resolve()
    expect(changed).not.toHaveBeenCalled()
  })
})
