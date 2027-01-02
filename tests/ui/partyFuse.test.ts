// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NearbyParty } from '@/application/multiplayer/nearbyParty'
import { PartyRound } from '@/application/party/partyRound'
import { createPartyArena } from '@/domain/party/arena'
import { initialParty } from '@/domain/party/rules'
import { createPartyHeader } from '@/ui/party/partyHud'
import { raceFeedback } from '../fixtures/raceFeedback'
import { requireFixture } from '../fixtures/requireFixture'
import { createScenarioRace } from '../fixtures/scenarioRaceSession'

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function setupRound(mode: 'hide' | 'potato') {
  const local = 1
  const setup = { mode, seed: 23, players: 2 } as const
  const party = new NearbyParty({
    round: () => 1, slot: () => local, host: () => false, now: () => 0, active: () => true, send: vi.fn(),
  })
  party.begin(setup, [0, 1])
  const round = new PartyRound({
    party, localSlot: () => local, partySlots: () => [0, 1], partyPose: () => undefined,
    partyComplete: vi.fn(), synchronizedElapsed: () => 0,
  }, setup, 1)
  let sequence = 0
  const publish = (state: ReturnType<typeof initialParty>) => party.receive({
    type: 'party-state', slot: 0, sequence: ++sequence, round: 1, state,
  }, 'host', true, undefined)
  publish(initialParty(setup, [0, 1]))
  const session = createScenarioRace({ forTrack: () => [], record: () => true, removeTrack: () => true })
  session.start(createPartyArena(setup.seed, setup.players).track, {
    mode: 'nearby', party: round, laps: 1, car: 'blue', difficulty: 'normal',
  })
  const feedback = raceFeedback()
  const hud = createPartyHeader(feedback, session, vi.fn())
  const render = (elapsed: number) => hud.renderRaceTiming({
    ...session.snapshot(), telemetry: { ...session.snapshot().telemetry, elapsed },
  })
  function destroy() {
    session.destroy()
    party.destroy()
  }
  return { round, feedback, hud, render, update: publish, destroy }
}

describe('Hot Potato fuse HUD', () => {
  it('shows the integer fuse, marks urgency at three seconds, and keeps match time separate', () => {
    const view = setupRound('potato')
    const initial = view.round.state
    const clock = requireFixture(view.hud.element.querySelector<HTMLElement>('.race-clock'))
    const fuse = requireFixture(view.hud.element.querySelector<HTMLElement>('.party-fuse'))
    const value = requireFixture(fuse.querySelector<HTMLElement>('.party-fuse-value'))

    for (const [seconds, expected, critical] of [
      [3.1, '4', false], [3, '3', true], [2, '2', true], [1, '1', true],
    ] as const) {
      view.update({ ...initial, phase: 'fuse', fuse: seconds, remaining: 62.3, carrier: 0 })
      view.render(12.2)
      expect(value.textContent).toBe(expected)
      expect(fuse.hasAttribute('data-critical')).toBe(critical)
      expect(clock.textContent).toBe('1:03')
      view.render(12.3)
    }

    expect(view.feedback.handle.mock.calls).toEqual([3, 2, 1].map(cue => [{ type: 'countdown', cue }]))
    view.destroy()
  })

  it('keeps urgency through a handoff, clears it on the next fuse, and hides it at finish', () => {
    const view = setupRound('potato')
    const initial = view.round.state
    const fuse = requireFixture(view.hud.element.querySelector<HTMLElement>('.party-fuse'))
    const value = requireFixture(fuse.querySelector<HTMLElement>('.party-fuse-value'))

    view.update({ ...initial, phase: 'fuse', fuse: 2.4, carrier: 0 })
    view.render(20)
    expect(fuse.hasAttribute('data-critical')).toBe(true)
    expect(fuse.hasAttribute('data-carrier')).toBe(false)

    view.update({ ...initial, phase: 'fuse', fuse: 1.7, carrier: 1 })
    view.render(20.7)
    expect(value.textContent).toBe('2')
    expect(fuse.hasAttribute('data-critical')).toBe(true)
    expect(fuse.hasAttribute('data-carrier')).toBe(true)

    view.update({ ...initial, phase: 'fuse', fuse: 8.4, carrier: 1, blast: 1, blastSlot: 0 })
    view.render(21)
    expect(value.textContent).toBe('9')
    expect(fuse.hasAttribute('data-critical')).toBe(false)
    expect(fuse.hasAttribute('data-carrier')).toBe(true)

    view.update({ ...initial, phase: 'finished', fuse: 0, carrier: -1, remaining: 0 })
    view.render(90)
    expect(fuse.hidden).toBe(true)

    view.destroy()
  })

  it('does not add a fuse for Hide & Ride', () => {
    const view = setupRound('hide')
    view.render(2)
    expect(view.hud.element.querySelector('.party-fuse')).toBeNull()
    view.destroy()
  })
})
