// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { CloudHttpError } from '@/application/progression/cloudHttp'
import { createFriendsModal } from '@/ui/modals/friendsModal'
import { decodeFriends, type Friend } from '@/domain/progression/friends'

const id = 'b4311ce9-984a-4f0a-9158-1e7b91a0b307'
const incoming: Friend = { id, name: 'MaxRacer', state: 'incoming' }
it('requires an explicit friend acceptance and refreshes the accepted list', async () => {
  const list = vi.fn<() => Promise<readonly Friend[]>>().mockResolvedValueOnce([incoming])
    .mockResolvedValueOnce([{ ...incoming, state: 'accepted', lastActiveDay: Math.floor(Date.now() / 86_400_000) }])
  const act = vi.fn(async () => undefined)
  const challenge = vi.fn()
  const modal = createFriendsModal({ list, act, challenge, find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  const find = (action: string) => modal.element.querySelector<HTMLButtonElement>('[data-action="' + action + '"]')
  await vi.waitFor(() => expect(find('friend-accept-' + id)?.disabled).toBe(false))
  expect(find('friend-challenge-' + id)).toBeNull()
  find('friend-accept-' + id)?.click()
  await vi.waitFor(() => expect(find('friend-challenge-' + id)?.disabled).toBe(false))
  expect(act).toHaveBeenCalledExactlyOnceWith(id, 'accept', expect.any(AbortSignal))
  find('friend-challenge-' + id)?.click()
  expect(challenge).toHaveBeenCalledWith(expect.objectContaining({ id, state: 'accepted' }))
  expect(modal.element.textContent).toContain('Active today')
  modal.dispose()
})
it('never exposes pending presence or avatar in the wire contract', () => {
  expect(decodeFriends({ items: [{ ...incoming, lastActiveDay: 20000 }] })).toBeNull()
  expect(decodeFriends({ items: [{ ...incoming, avatar: { car: 'blue', rarity: 'Legendary' } }] })).toBeNull()
  expect(decodeFriends({ items: [incoming, incoming] })).toBeNull()
  expect(decodeFriends({ items: [incoming] })).toEqual([incoming])
})
it('does not apply late account responses after disposal', async () => {
  let finish: (items: readonly Friend[]) => void = () => undefined
  const list = () => new Promise<readonly Friend[]>(resolve => { finish = resolve })
  const modal = createFriendsModal({ list, act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  modal.dispose()
  finish([incoming])
  await Promise.resolve()
  expect(modal.element.textContent).not.toContain('MaxRacer')
})

it.each([
  [new CloudHttpError('not-found', 404), 'Player not found or unavailable'],
  [new CloudHttpError('server', 503), 'Friends service temporarily unavailable (HTTP 503)'],
  [new CloudHttpError('network'), 'Could not reach Track Forge'],
] as const)('distinguishes lookup failures and leaves retry available: %s', async (error, message) => {
  const lookup = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('Fwenk')
  const modal = createFriendsModal({ list: async () => [], act: vi.fn(), find: lookup, request: vi.fn(), current: () => true }, vi.fn())
  try {
    const input = modal.element.querySelector<HTMLInputElement>('#friend-search-name')
    const search = modal.element.querySelector<HTMLButtonElement>('[data-action="friends-find"]')
    const request = modal.element.querySelector<HTMLButtonElement>('[data-action="friends-request"]')
    if (!input || !search || !request) throw new Error('Missing friend controls')
    await vi.waitFor(() => expect(input.disabled).toBe(false))
    input.value = 'Fwenk'
    input.dispatchEvent(new Event('input'))
    search.click()
    await vi.waitFor(() => expect(modal.element.textContent).toContain(message))
    expect(request.hidden).toBe(true)
    expect(search.disabled).toBe(false)
    search.click()
    await vi.waitFor(() => expect(request.hidden).toBe(false))
    expect(modal.element.textContent).toContain('Found Fwenk.')
  } finally { modal.dispose() }
})
