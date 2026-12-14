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
  const view = createNearbyReactionView(reactions, slot => `Racer ${slot}`)
  const receive = (slot: number, reaction: RaceReaction, sequence = 1) =>
    reactions.receive({ type: 'reaction', slot, round: 1, sequence, reaction }, !host, host ? slot : undefined)
  return { view, receive, send, reactions }
}

afterEach(() => vi.useRealTimers())

describe('Nearby reaction presentation', () => {
  it.each([true, false])('animates all eight racers independently (host=%s)', host => {
    const { view, receive } = setup(host)
    const stages = Array.from({ length: 8 }, (_, slot) => view.stageFor(slot))
    for (let slot = 0; slot < 8; slot++) receive(slot, 'skull')
    for (const stage of stages) expect(stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(1)
    vi.advanceTimersByTime(2000)
    receive(1, 'smile', 2)
    expect(view.stageFor(1).querySelector('[aria-label="skull"]')).toBeTruthy()
    vi.advanceTimersByTime(1000)
    expect(view.stageFor(1).querySelector('[aria-label="smile"]')).toBeTruthy()
    for (const [slot, stage] of stages.entries()) {
      expect(stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(slot === 1 ? 1 : 0)
    }
    view.cleanup()
    vi.advanceTimersByTime(3000)
    for (const stage of stages) expect(stage.querySelectorAll('.nearby-reaction-pop')).toHaveLength(0)
  })

  it('keeps only the newest pending reaction for a racer and cancels playback on cleanup', () => {
    const { view, receive } = setup(false)
    const stage = view.stageFor(0)
    receive(0, 'skull')
    receive(0, 'smile', 2)
    receive(0, 'taunt', 3)
    expect(stage.querySelector('[aria-label="skull"]')).not.toBeNull()
    vi.advanceTimersByTime(3000)
    expect(stage.querySelector('[aria-label="taunt"]')).not.toBeNull()
    expect(stage.querySelector('[aria-label="smile"]')).toBeNull()
    receive(0, 'peace', 4)
    view.cleanup()
    vi.advanceTimersByTime(6000)
    expect(stage.querySelector('.nearby-reaction-pop')).toBeNull()
  })

  it('restores the remaining cooldown when a results view is recreated', () => {
    const { view, reactions } = setup(false)
    expect(reactions.send('cool')).toBe(true)
    view.cleanup()
    vi.advanceTimersByTime(1000)
    const recreated = createNearbyReactionView(reactions, slot => `Racer ${slot}`)
    const control = recreated.element.querySelector<HTMLButtonElement>('[data-action="nearby-reaction-cool"]')
    expect(control?.disabled).toBe(true)
    vi.advanceTimersByTime(1000)
    expect(control?.disabled).toBe(false)
    recreated.cleanup()
  })

  it('shows guest reactions simultaneously and sends from one tap', () => {
    const { view, receive, send } = setup(false)
    receive(0, 'taunt')
    expect(view.element.querySelectorAll('.nearby-reaction-dock .nearby-reaction-static')).toHaveLength(8)
    expect(view.stageFor(0).querySelector('.nearby-reaction-pop [aria-label="taunt"]')).toBeTruthy()
    receive(2, 'smile')
    expect(view.stageFor(0).querySelector('.nearby-reaction-pop')).toBeTruthy()
    expect(view.stageFor(2).querySelector('.nearby-reaction-pop')).toBeTruthy()
    const control = view.element.querySelector<HTMLButtonElement>('[data-action="nearby-reaction-cool"]')
    expect(control?.disabled).toBe(false)
    control?.click()
    expect(send).toHaveBeenCalledOnce()
    expect(control?.disabled).toBe(true)
    vi.advanceTimersByTime(2000)
    expect(control?.disabled).toBe(false)
    vi.advanceTimersByTime(1000)
    expect(view.stageFor(0).querySelector('.nearby-reaction-pop')).toBeNull()
    expect(view.stageFor(2).querySelector('.nearby-reaction-pop')).toBeNull()
    view.cleanup()
  })
})

it('renders a received 16-frame reaction even when the receiver has only free reactions equipped', () => {
  const { view, receive } = setup(false)
  expect(view.element.querySelector('[data-action="nearby-reaction-trash-talk"]')).toBeNull()
  receive(0, 'trash-talk')
  const icon = view.stageFor(0).querySelector('[aria-label="trash-talk"]')
  expect(icon?.getAttribute('data-reaction-grid')).toBe('4')
  expect(icon?.classList.contains('race-reaction')).toBe(true)
  view.cleanup()
})
