// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RaceReaction } from '@/domain/progression/trackChallenge'
import { NearbyReactions } from '@/application/multiplayer/nearbyReactions'
import { createNearbyReactionView } from '@/ui/components/nearbyReactionView'

function setup(host: boolean) {
  vi.useFakeTimers()
  const send = vi.fn()
  const reactions = new NearbyReactions({
    state: () => ({ phase: 'racing', round: 1, role: host ? 'host' : 'guest', slot: host ? 0 : 1 }),
    finished: () => true, endpoints: () => ['peer'], now: () => Date.now(), send,
  })
  const view = createNearbyReactionView(reactions, host, slot => 'Racer ' + slot)
  const receive = (slot: number, reaction: RaceReaction) =>
    reactions.receive({ type: 'reaction', slot, round: 1, sequence: 1, reaction }, !host, host ? slot : undefined)
  return { view, receive, send, reactions }
}

afterEach(() => vi.useRealTimers())

describe('Nearby reaction presentation', () => {
  it('queues host reactions without replacing the active animation', () => {
    const { view, receive } = setup(true)
    expect(view.element.contains(view.stage)).toBe(false)
    receive(1, 'skull')
    receive(2, 'smile')
    expect(view.stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(1)
    expect(view.stage.querySelector('.nearby-reaction-pop')?.textContent).toContain('Racer 1')
    vi.advanceTimersByTime(3000)
    expect(view.stage.querySelector('.nearby-reaction-pop')?.textContent).toContain('Racer 2')
    view.cleanup()
    expect(view.stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(0)
  })

  it('restores the remaining cooldown when a results view is recreated', () => {
    const { view, reactions } = setup(false)
    expect(reactions.send('cool')).toBe(true)
    view.cleanup()
    vi.advanceTimersByTime(1000)
    const recreated = createNearbyReactionView(reactions, false, slot => 'Racer ' + slot)
    const control = recreated.element.querySelector<HTMLButtonElement>('[data-action="nearby-reaction-cool"]')
    expect(control?.disabled).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(control?.disabled).toBe(false)
    recreated.cleanup()
  })

  it('shows guest reactions simultaneously and sends from one tap', () => {
    const { view, receive, send } = setup(false)
    receive(0, 'taunt')
    expect(view.element.querySelectorAll('.nearby-reaction-dock .race-reaction')).toHaveLength(8)
    expect(view.stage.querySelector('.nearby-reaction-pop [aria-label="taunt"]')).toBeTruthy()
    receive(2, 'smile')
    expect(view.stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(2)
    const control = view.element.querySelector<HTMLButtonElement>('[data-action="nearby-reaction-cool"]')
    expect(control?.disabled).toBe(false)
    control?.click()
    expect(send).toHaveBeenCalledOnce()
    expect(control?.disabled).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(control?.disabled).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(view.stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(0)
    view.cleanup()
  })
})

it('renders a received 16-frame reaction even when the receiver has only free reactions equipped', () => {
  const { view, receive } = setup(false)
  expect(view.element.querySelector('[data-action="nearby-reaction-trash-talk"]')).toBeNull()
  receive(0, 'trash-talk')
  const icon = view.stage.querySelector('[aria-label="trash-talk"]')
  expect(icon?.getAttribute('data-reaction-grid')).toBe('4')
  expect(icon?.classList.contains('race-reaction')).toBe(true)
  view.cleanup()
})
