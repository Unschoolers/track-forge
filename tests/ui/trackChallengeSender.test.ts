// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { Friend } from '@/domain/progression/friends'
import { createTrackChallengeSender } from '@/ui/components/trackChallengeSender'

vi.mock('@/infrastructure/export/trackExport', () => ({ serializeSharedTrack: vi.fn(async () => 'signed') }))

const friends: Friend[] = [
  { id: 'a', name: 'Alex', state: 'accepted', avatar: { car: 'blue', rarity: 'Common' } },
  { id: 'b', name: 'Blair', state: 'outgoing' },
]
const track = {} as Track
const ghost = {} as CreatorGhostChallenge

function setup(selectedId?: string) {
  const send = vi.fn(async () => {})
  const current = vi.fn(() => true)
  const sender = createTrackChallengeSender(track, ghost, {
    list: async () => friends, send, current, selectedId, playerName: 'Julien',
  })
  document.body.replaceChildren(sender.element, sender.actions)
  const submit = sender.actions.querySelector('button')
  if (!submit) throw new Error('Missing submit')
  const consent = sender.actions.querySelector('input')
  if (!consent) throw new Error('Missing consent')
  return { sender, send, current, submit, consent }
}

it('shows the selected accepted friend and requires consent and explicit sending', async () => {
  const { sender, send, submit, consent } = setup('a')
  await vi.waitFor(() => expect(sender.element.querySelector('.challenge-matchup')?.textContent).toContain('Julien'))
  expect(sender.element.querySelector('.challenge-matchup')?.textContent).toContain('Alex')
  expect(sender.element.querySelector('img')).not.toBeNull()
  expect(submit.disabled).toBe(true)
  consent.click()
  expect(send).not.toHaveBeenCalled()
  submit.click()
  await vi.waitFor(() => expect(send).toHaveBeenCalledWith('a', 'signed', expect.any(String), expect.any(AbortSignal)))
  await vi.waitFor(() => expect(sender.actions.textContent).toContain('Challenge sent to Alex'))
  expect(submit.disabled).toBe(true)
  sender.dispose()
})

it('does not substitute another friend when the selected friend is unavailable', async () => {
  const { sender, submit, consent, send } = setup('b')
  await vi.waitFor(() => expect(sender.element.textContent).toContain('no longer available'))
  consent.click()
  expect(submit.disabled).toBe(true)
  expect(send).not.toHaveBeenCalled()
  sender.dispose()
})

it('selects only accepted friends and prevents sending after account changes', async () => {
  const { sender, submit, consent, current, send } = setup()
  const picker = sender.element.querySelector('select')
  if (!picker) throw new Error('Missing picker')
  await vi.waitFor(() => expect(picker.options.length).toBe(2))
  picker.value = 'a'
  picker.dispatchEvent(new Event('change'))
  consent.click()
  expect(submit.disabled).toBe(false)
  current.mockReturnValue(false)
  submit.click()
  expect(send).not.toHaveBeenCalled()
  sender.dispose()
})
