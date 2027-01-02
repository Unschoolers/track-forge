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
  const find = (action: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  await vi.waitFor(() => expect(find('friends-refresh')?.disabled).toBe(false))
  find('friends-tab-requests')?.click()
  expect(find(`friend-accept-${id}`)).not.toBeNull()
  expect(find(`friend-challenge-${id}`)).toBeNull()
  find(`friend-accept-${id}`)?.click()
  await vi.waitFor(() => expect(find('friends-refresh')?.disabled).toBe(false))
  find('friends-tab-friends')?.click()
  expect(act).toHaveBeenCalledExactlyOnceWith(id, 'accept', expect.any(AbortSignal))
  find(`friend-challenge-${id}`)?.click()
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
  expect(modal.element.textContent).toContain('Loading friends…')
  expect(modal.element.querySelector('.modal-body')?.textContent).not.toContain('Loading friends…')
  modal.dispose()
  expect(modal.element.textContent).not.toContain('Loading friends…')
  finish([incoming])
  await Promise.resolve()
  expect(modal.element.textContent).not.toContain('MaxRacer')
})

it.each([
  [new CloudHttpError('not-found', 404), 'Player not found or unavailable'],
  [new CloudHttpError('server', 503), 'Friends service temporarily unavailable (HTTP 503)'],
  [new CloudHttpError('network'), 'Could not reach Wheeligans'],
] as const)('distinguishes lookup failures and leaves retry available: %s', async (error, message) => {
  const lookup = vi.fn().mockRejectedValueOnce(error).mockResolvedValueOnce('Fwenk')
  const modal = createFriendsModal({ list: async () => [], act: vi.fn(), find: lookup, request: vi.fn(), current: () => true }, vi.fn())
  try {
    await vi.waitFor(() => expect(modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.disabled).toBe(false))
    modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.click()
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

it('prioritizes accepted racers and hides management actions behind a disclosure', async () => {
  const accepted: Friend = { id: 'a4311ce9-984a-4f0a-9158-1e7b91a0b307', name: 'Fwenk', state: 'accepted' }
  const act = vi.fn(async () => undefined)
  const modal = createFriendsModal({
    list: async () => [incoming, accepted], act, challenge: vi.fn(),
    find: vi.fn(), request: vi.fn(), current: () => true,
  }, vi.fn())
  const find = (action: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  try {
    await vi.waitFor(() => expect(find(`friend-more-${accepted.id}`)?.disabled).toBe(false))
    const rows = [...modal.element.querySelectorAll('.friends-row')]
    expect(rows.map(row => row.querySelector('.inbox-title')?.textContent)).toEqual(['Fwenk'])
    expect(rows[0]?.querySelector('.friends-avatar')?.textContent).toBe('F')
    expect(modal.element.textContent).toContain('Friends (1)')
    const more = find(`friend-more-${accepted.id}`)
    const panel = find(`friend-block-${accepted.id}`)?.closest<HTMLElement>('.friends-secondary')
    expect(panel?.hidden).toBe(true)
    expect(more?.getAttribute('aria-expanded')).toBe('false')
    more?.click()
    expect(panel?.hidden).toBe(false)
    expect(more?.getAttribute('aria-expanded')).toBe('true')
    find('friends-tab-requests')?.click()
    expect(find(`friend-more-${incoming.id}`)).not.toBeNull()
    find('friends-tab-friends')?.click()
    expect(act).not.toHaveBeenCalled()
    find(`friend-more-${accepted.id}`)?.click()
    find(`friend-remove-${accepted.id}`)?.click()
    await vi.waitFor(() => expect(act).toHaveBeenCalledExactlyOnceWith(accepted.id, 'remove', expect.any(AbortSignal)))
  } finally { modal.dispose() }
})

it('keeps long identities and presence readable and restores focus from the actions disclosure', async () => {
  const name = 'MaximumLengthRacerName24'
  const friend: Friend = {
    id: 'c4311ce9-984a-4f0a-9158-1e7b91a0b307', name, state: 'accepted',
    lastActiveDay: Math.floor(Date.now() / 86_400_000) - 2,
    avatar: { car: 'blue', rarity: 'Rare' },
  }
  const modal = createFriendsModal({ list: async () => [friend], act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  document.body.append(modal.element)
  try {
    await vi.waitFor(() => expect(modal.element.querySelector<HTMLButtonElement>(`[data-action="friend-more-${friend.id}"]`)?.disabled).toBe(false))
    const more = modal.element.querySelector<HTMLButtonElement>(`[data-action="friend-more-${friend.id}"]`)
    expect(modal.element.textContent).toContain(name)
    expect(modal.element.textContent).toContain('Active 2 days ago')
    expect(more?.getAttribute('aria-label')).toBe(`More actions for ${name}`)
    expect(more?.querySelector('svg[aria-hidden="true"] circle')).not.toBeNull()
    more?.click()
    const panel = modal.element.querySelector<HTMLElement>(`#friend-actions-${friend.id}`)
    const block = panel?.querySelector<HTMLButtonElement>(`[data-action="friend-block-${friend.id}"]`)
    expect(panel?.hidden).toBe(false)
    block?.focus()
    const dismissDialog = vi.fn()
    modal.element.addEventListener('keydown', dismissDialog)
    block?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    expect(dismissDialog).not.toHaveBeenCalled()
    expect(panel?.hidden).toBe(true)
    expect(more?.getAttribute('aria-expanded')).toBe('false')
    expect(document.activeElement).toBe(more)
  } finally { modal.dispose(); modal.element.remove() }
})

it('refreshes activity on foreground without polling or updating a disposed dialog', async () => {
  const list = vi.fn(async () => [incoming])
  const modal = createFriendsModal({ list, act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('visible')
  try {
    await vi.waitFor(() => expect(modal.element.querySelector<HTMLButtonElement>('[data-action="friends-refresh"]')?.disabled).toBe(false))
    expect(modal.element.textContent).not.toContain('Loading friends…')
    modal.element.querySelector<HTMLButtonElement>('[data-action="friends-tab-requests"]')?.click()
    const row = modal.element.querySelector('.friends-row')
    expect(row?.textContent).toContain('MaxRacer')
    document.dispatchEvent(new Event('visibilitychange'))
    expect(modal.element.textContent).toContain('Loading friends…')
    expect(modal.element.querySelector('.modal-body')?.textContent).not.toContain('Loading friends…')
    expect(modal.element.querySelector('.friends-row')).toBe(row)
    await vi.waitFor(() => expect(modal.element.textContent).not.toContain('Loading friends…'))
    expect(list).toHaveBeenCalledTimes(2)
    modal.dispose()
    document.dispatchEvent(new Event('visibilitychange'))
    expect(list).toHaveBeenCalledTimes(2)
  } finally {
    modal.dispose()
    visibility.mockRestore()
  }
})

it('refreshes on native resume, coalesces concurrent visibility events and leaves search alone', async () => {
  const list = vi.fn(async () => [incoming])
  const modal = createFriendsModal({ list, act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  const resume = () => window.dispatchEvent(new Event('trackforge:resume'))
  const ready = () => vi.waitFor(() => expect(modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.disabled).toBe(false))
  document.body.append(modal.element)
  try {
    await ready()
    resume()
    expect(list).toHaveBeenCalledTimes(2)
    document.dispatchEvent(new Event('visibilitychange'))
    await ready()
    expect(list).toHaveBeenCalledTimes(2)
    modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.click()
    expect(modal.element.querySelector('#friend-search-name')).not.toBeNull()
    resume()
    expect(list).toHaveBeenCalledTimes(2)
  } finally {
    modal.dispose()
    modal.element.remove()
  }
  resume()
  expect(list).toHaveBeenCalledTimes(2)
})

it('opens a modal exact-name search and returns to friends', async () => {
  const modal = createFriendsModal({ list: async () => [], act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  document.body.append(modal.element)
  try {
    await vi.waitFor(() => expect(modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.disabled).toBe(false))
    modal.element.querySelector<HTMLButtonElement>('[data-action="friends-add"]')?.click()
    const input = modal.element.querySelector<HTMLInputElement>('#friend-search-name')
    const addButton = modal.element.querySelector<HTMLButtonElement>('[data-action="friends-find"]')
    await vi.waitFor(() => expect(input?.disabled).toBe(false))
    expect(input?.closest('[role=dialog]')?.getAttribute('aria-label')).toBe('Add a friend')
    expect(input?.labels?.[0]?.textContent).toBe('Exact player name')
    expect(addButton?.disabled).toBe(true)
    expect(document.activeElement?.getAttribute('data-action')).toBe('close-dialog')
    input?.focus()
    expect(document.activeElement).toBe(input)
    modal.element.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(input?.isConnected).toBe(false)
    expect(document.activeElement?.getAttribute('data-action')).toBe('friends-add')
  } finally { modal.dispose(); modal.element.remove() }
})

it.each([
  ['account', 'Friend challenges are unavailable for your account.'],
  ['track', 'Choose a personal or downloaded track to challenge a friend.'],
  ['ghost', 'Challenge requires your own saved ghost. Finish a race on this track first.'],
] as const)('explains the %s challenge restriction with the accepted friends list', async (challengeUnavailableReason, message) => {
  const accepted: Friend = { id: 'd4311ce9-984a-4f0a-9158-1e7b91a0b307', name: 'Fwenk', state: 'accepted' }
  const modal = createFriendsModal({ list: async () => [accepted], act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true, challengeUnavailableReason }, vi.fn())
  try {
    await vi.waitFor(() => expect(modal.element.querySelector('.friends-row')).not.toBeNull())
    const row = modal.element.querySelector('.friends-row')
    const requirement = row?.nextElementSibling
    expect(requirement?.textContent).toBe(message)
    expect(row?.querySelector('[data-action^="friend-challenge-"]')).toBeNull()
  } finally { modal.dispose() }
})

it('shows requests without counting sent requests in the badge', async () => {
  const outgoing: Friend = { id: 'e4311ce9-984a-4f0a-9158-1e7b91a0b307', name: 'SentRacer', state: 'outgoing' }
  const modal = createFriendsModal({ list: async () => [incoming, outgoing], act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  try {
    const requests = modal.element.querySelector<HTMLButtonElement>('[data-action="friends-tab-requests"]')
    await vi.waitFor(() => expect(requests?.querySelector('.friends-badge')?.textContent).toBe('1'))
    expect(requests?.getAttribute('aria-pressed')).toBe('false')
    requests?.click()
    expect(requests?.getAttribute('aria-pressed')).toBe('true')
    expect([...modal.element.querySelectorAll('.friends-list h3.setup-label')].map(node => node.textContent)).toEqual(['Received', 'Sent'])
    expect(modal.element.querySelectorAll('.friends-row')).toHaveLength(2)
  } finally { modal.dispose() }
})

it('keeps the requests view available when both groups are empty', async () => {
  const modal = createFriendsModal({ list: async () => [], act: vi.fn(), find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  try {
    const requests = modal.element.querySelector<HTMLButtonElement>('[data-action="friends-tab-requests"]')
    await vi.waitFor(() => expect(requests?.disabled).toBe(false))
    expect(requests?.querySelector('.friends-badge')).toBeNull()
    requests?.click()
    expect(modal.element.querySelectorAll('.friends-list .inbox-description')).toHaveLength(2)
  } finally { modal.dispose() }
})

async function openInvite(find: (name: string, signal: AbortSignal) => Promise<string>) {
  const items: Friend[] = []
  const request = vi.fn(async (name: string) => { items.push({ id, name, state: 'outgoing' }) })
  const modal = createFriendsModal({ list: async () => items, act: vi.fn(), find, request, current: () => true }, vi.fn())
  const button = (key: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="friends-${key}"]`)
  await vi.waitFor(() => expect(button('add')?.disabled).toBe(false))
  button('add')?.click()
  const input = modal.element.querySelector('input')
  if (!input) throw new Error('Missing exact name field')
  input.value = '  apexfox  '
  input.dispatchEvent(new Event('input'))
  button('find')?.click()
  return { modal, request, input, button }
}

it('requires explicit confirmation of the current match, then displays the pending request without a badge', async () => {
  const lookup = vi.fn(async () => 'ApexFox')
  const { modal, request, button, input } = await openInvite(lookup)
  try {
    await vi.waitFor(() => expect(button('request')?.disabled).toBe(false))
    expect(lookup).toHaveBeenCalledWith('apexfox', expect.any(AbortSignal))
    expect(request).not.toHaveBeenCalled()
    button('change')?.click()
    expect(button('request')?.hidden).toBe(true)
    expect(input.value).toBe('ApexFox')
    expect(modal.element.querySelector('.friend-match')?.textContent).toBe('')
    button('find')?.click()
    await vi.waitFor(() => expect(button('request')?.disabled).toBe(false))
    button('request')?.click()
    button('request')?.click()
    await vi.waitFor(() => expect(modal.element.textContent).toContain('Friend request sent to ApexFox.'))
    expect(request).toHaveBeenCalledOnce()
    expect(request).toHaveBeenCalledWith('ApexFox', expect.any(AbortSignal))
    expect(button('tab-requests')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.element.querySelector('.friends-badge')).toBeNull()
    expect(modal.element.querySelector('.friends-row')?.textContent).toContain('Request pending')
  } finally { modal.dispose() }
})

it('consumes Android Back during lookup, ignores the late match and keeps the roster', async () => {
  let resolve: (name: string) => void = () => undefined
  const lookup = vi.fn((_name: string, _signal: AbortSignal) => new Promise<string>(done => { resolve = done }))
  const { modal, request, button } = await openInvite(lookup)
  try {
    const event = new Event('trackforge:android-back', { cancelable: true })
    window.dispatchEvent(event)
    expect(event.defaultPrevented).toBe(true)
    expect(lookup.mock.calls[0]?.[1].aborted).toBe(true)
    resolve('ApexFox')
    await Promise.resolve()
    expect(button('request')).toBeNull()
    expect(button('add')?.disabled).toBe(false)
    expect(request).not.toHaveBeenCalled()
  } finally { modal.dispose() }
})

it('accepts a separate starter portrait field while preserving older friend rows', () => {
  const friend = { id: '11111111-1111-4111-8111-111111111111', name: 'Racer', state: 'accepted' }
  const starter = { starterId: 'starter:rebel', rarity: 'Common' }
  const playerReference = 'TF-0123456789ABCDEF01234567'
  expect(decodeFriends({ items: [{ ...friend, starterAvatar: starter, playerReference }] })?.[0]).toMatchObject({ avatar: starter, playerReference })
  expect(decodeFriends({ items: [{ ...friend, starterAvatar: { ...starter, starterId: 'invalid' } }] })).toBeNull()
  expect(decodeFriends({ items: [{ ...friend, state: 'incoming', starterAvatar: starter }] })).toBeNull()
})

const publicFriend: Friend = {
  id, name: 'MaxRacer', state: 'accepted', playerReference: 'TF-0123456789ABCDEF01234567',
}

it('copies the displayed public identity only after an explicit action and preserves friend actions', async () => {
  const writeText = vi.fn(async () => undefined)
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const challenge = vi.fn()
  const modal = createFriendsModal({ list: async () => [publicFriend], act: vi.fn(), challenge,
    find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}-${id}"]`)
  try {
    await vi.waitFor(() => expect(action('friend-profile')?.disabled).toBe(false))
    action('friend-profile')?.click()
    const panel = modal.element.querySelector('.friends-profile-actions')
    expect(panel?.textContent).toContain(publicFriend.name)
    expect(panel?.textContent).toContain(publicFriend.playerReference)
    expect(panel?.hasAttribute('hidden')).toBe(false)
    expect(action('friend-profile')?.getAttribute('aria-expanded')).toBe('true')
    expect(writeText).not.toHaveBeenCalled()
    action('friend-copy-name')?.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledWith(publicFriend.name))
    action('friend-copy-id')?.click()
    await vi.waitFor(() => expect(writeText).toHaveBeenLastCalledWith(publicFriend.playerReference))
    action('friend-profile')?.click()
    expect(panel?.hasAttribute('hidden')).toBe(true)
    expect(action('friend-more')?.disabled).toBe(false)
    action('friend-more')?.click()
    expect(modal.element.querySelector<HTMLElement>(`#friend-actions-${id}`)?.hidden).toBe(false)
    action('friend-challenge')?.click()
    expect(challenge).toHaveBeenCalledWith(publicFriend)
  } finally {
    modal.dispose()
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('offers a selectable manual value when clipboard access fails', async () => {
  const writeText = vi.fn(async () => { throw new Error('Clipboard denied') })
  const original = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } })
  const modal = createFriendsModal({ list: async () => [publicFriend], act: vi.fn(), find: vi.fn(),
    request: vi.fn(), current: () => true }, vi.fn())
  document.body.append(modal.element)
  const action = (name: string) => modal.element.querySelector<HTMLButtonElement>(`[data-action="${name}-${id}"]`)
  try {
    await vi.waitFor(() => expect(action('friend-profile')?.disabled).toBe(false))
    action('friend-profile')?.click()
    action('friend-copy-id')?.click()
    await vi.waitFor(() => expect(modal.element.querySelector<HTMLInputElement>('.friends-profile-fallback')?.value).toBe(publicFriend.playerReference))
    expect(modal.element.querySelector<HTMLInputElement>('.friends-profile-fallback')?.readOnly).toBe(true)
  } finally {
    modal.dispose()
    modal.element.remove()
    if (original) Object.defineProperty(navigator, 'clipboard', original)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

it('does not substitute a relationship ID for a missing legacy public player ID', async () => {
  const legacy: Friend = { id, name: 'MaxRacer', state: 'accepted' }
  const modal = createFriendsModal({ list: async () => [legacy], act: vi.fn(), find: vi.fn(),
    request: vi.fn(), current: () => true }, vi.fn())
  try {
    await vi.waitFor(() => expect(modal.element.querySelector(`[data-action="friend-profile-${id}"]`)).not.toBeNull())
    modal.element.querySelector<HTMLButtonElement>(`[data-action="friend-profile-${id}"]`)?.click()
    expect(modal.element.querySelector('.friends-profile-actions')?.textContent).not.toContain(id)
    expect(modal.element.querySelector<HTMLButtonElement>(`[data-action="friend-copy-id-${id}"]`)?.disabled).toBe(true)
    expect(modal.element.querySelector(`[data-action="friend-copy-name-${id}"]`)).not.toBeNull()
  } finally { modal.dispose() }
})

it('opens the Requests tab immediately when reached from a notification', async () => {
  const modal = createFriendsModal({ requests: true, list: async () => [incoming], act: vi.fn(),
    find: vi.fn(), request: vi.fn(), current: () => true }, vi.fn())
  try {
    await vi.waitFor(() => expect(modal.element.querySelector(`[data-action="friend-accept-${id}"]`)).not.toBeNull())
    expect(modal.element.querySelector('[data-action="friends-tab-requests"]')?.getAttribute('aria-pressed')).toBe('true')
  } finally { modal.dispose() }
})
