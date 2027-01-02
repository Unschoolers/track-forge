// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest'
import { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { NearbyParty, HORN_COOLDOWN_MS } from '@/application/multiplayer/nearbyParty'
import { PartyRound } from '@/application/party/partyRound'
import { createPartyArena } from '@/domain/party/arena'
import { initialParty } from '@/domain/party/rules'
import { EMPTY_PARTY_PAINT } from '@/domain/party/paint'
import { createAppSnapshot, createUiPreferences } from '../fixtures/visualAppSnapshot'
import { RaceInputController, inputForRaceFrame } from '@/phaser/input/raceInput'
import { createRaceHud } from '@/ui/screens/raceHud'
import { createPartyHeader } from '@/ui/party/partyHud'
import { drivingTools } from '@/ui/party/drivingTools'
import { partyEntry, partyResults } from '@/ui/party/partyMenu'
import { paintPanel } from '@/ui/party/paintPanel'
import { raceFeedback } from '../fixtures/raceFeedback'
import { requireFixture } from '../fixtures/requireFixture'
import { nearbyTransportStub } from '../fixtures/scenarioNearbyTransport'
import { advanceToFirstRaceTick, createScenarioRace } from '../fixtures/scenarioRaceSession'

vi.mock('@/presentation/livePaintSurface', () => ({
  LivePaintSurface: class {
    readonly canvas = document.createElement('canvas')
    update() { return true }
  },
}))

afterEach(() => {
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function action(container: HTMLElement, name: string) {
  return requireFixture(container.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
}

function hideGuest(seed = 0) {
  const setup = { mode: 'hide', seed, players: 2 } as const
  const party = new NearbyParty({
    round: () => 1, slot: () => 1, host: () => false, now: () => 0, active: () => true, send: vi.fn(),
  })
  party.begin(setup, [0, 1])
  const round = new PartyRound({
    party, localSlot: () => 1, partySlots: () => [0, 1], partyPose: () => undefined,
    partyComplete: vi.fn(), synchronizedElapsed: () => 0,
  }, setup, 1)
  const finish = () => party.receive({
    type: 'party-state', slot: 0, sequence: 1, round: 1, state: {
      ...initialParty(setup, [0, 1]), phase: 'finished', remaining: 0, reveal: [{ slot: 1, x: 100, y: 300 }],
    },
  }, 'host', true, undefined)
  return { round, finish, party }
}

describe('Party and driving controls', () => {
  it('starts either unranked mode and routes Join to nearby discovery', () => {
    const host = vi.fn(), scan = vi.fn()
    const panel = partyEntry(host, scan)
    action(panel, 'host-party-hide').click()
    action(panel, 'host-party-potato').click()
    action(panel, 'join-party').click()
    expect(host.mock.calls).toEqual([['hide'], ['potato']])
    expect(scan).toHaveBeenCalledOnce()
    expect(panel.querySelectorAll('button')).toHaveLength(3)
  })

  it('honks on touch once while driving solo, rearming only after the cooldown', () => {
    const session = createScenarioRace({ forTrack: () => [], record: () => true, removeTrack: () => true })
    session.start(createPartyArena(42, 2).track, { mode: 'normal', laps: 1, car: 'blue', difficulty: 'normal' })
    const feedback = raceFeedback()
    const tools = drivingTools(session, document.body, vi.fn(), { feedback })
    const horn = action(tools.dock, 'honk')
    tools.update(session.snapshot())
    expect(horn.disabled).toBe(true)
    advanceToFirstRaceTick(session)
    const now = vi.spyOn(performance, 'now').mockReturnValue(0)
    tools.update(session.snapshot())
    horn.dispatchEvent(new PointerEvent('pointerdown', { pointerType: 'touch', cancelable: true }))
    horn.click()
    expect(feedback.handle).toHaveBeenCalledExactlyOnceWith({ type: 'horn', volume: 1 })
    now.mockReturnValue(HORN_COOLDOWN_MS)
    tools.update(session.snapshot())
    horn.click()
    expect(feedback.handle).toHaveBeenCalledTimes(2)
    expect(tools.dock.querySelector('[data-action=open-paint]')).toBeNull()
    tools.destroy()
    session.destroy()
  })

  it.each([0, 1])('shows both pedals and only our own marker for either role with seed %i', seed => {
    const { round, party } = hideGuest(seed)
    const { track } = createPartyArena(seed, 2)
    const session = createScenarioRace({ forTrack: () => [], record: () => true, removeTrack: () => true })
    session.start(track, { mode: 'nearby', party: round, laps: 1, car: 'blue', difficulty: 'normal' })
    const preferences = createUiPreferences({ pedalMode: 'auto' })
    const snapshot = createAppSnapshot(track, { mode: 'race', preferences })
    const feedback = raceFeedback()
    const peers = vi.spyOn(session, 'nearbyGhosts')
    const controls = new RaceInputController()
    const hud = createRaceHud(snapshot, session, controls, {
      pause: vi.fn(), header: createPartyHeader.bind(null, feedback), audio: { feedback },
    })
    const map = requireFixture(hud.element.querySelector<HTMLElement>('.hide-minimap'))
    expect(round.waiting).toBe(seed === 1)
    expect(map.hidden).toBe(false)
    expect(map.querySelectorAll('[data-zone]')).toHaveLength(4)
    expect(map.querySelectorAll('circle')).toHaveLength(1)
    expect(map.querySelector('[data-map-player]')).toBeTruthy()
    expect(map.querySelector('[data-kind="finish"]')).toBeNull()
    expect(peers).not.toHaveBeenCalled()
    expect(action(hud.element, 'throttle').hidden).toBe(false)
    expect(action(hud.element, 'brake').hidden).toBe(false)
    expect(inputForRaceFrame(controls, snapshot, session.snapshot(), false).throttle).toBe(0)
    controls.beginThrottle(1)
    expect(inputForRaceFrame(controls, snapshot, session.snapshot(), false).throttle).toBe(1)
    expect(preferences.pedalMode).toBe('auto')
    hud.destroy()
    session.destroy()
    party.destroy()
  })

  it('lets the waiting seeker hear a remote horn with the live camera and measured car', () => {
    const { round, party } = hideGuest(1)
    expect(round.waiting).toBe(true)
    const session = createScenarioRace({ forTrack: () => [], record: () => true, removeTrack: () => true })
    session.start(createPartyArena(1, 2).track, { mode: 'nearby', party: round, laps: 1, car: 'blue', difficulty: 'normal' })
    const player = requireFixture(session.snapshot().state?.vehicles[0])
    const feedback = raceFeedback()
    const partyPose = vi.fn(() => ({
      x: player.x + 425, y: player.y, car: 'red' as const, t: 0, angle: 0, z: 0, structureRunId: null,
    }))
    let rotation = 0
    const tools = drivingTools(session, document.body, vi.fn(), {
      feedback, nearby: { party, partyPose, localSlot: () => 1 }, raceCameraRotation: () => rotation,
    })
    rotation = -Math.PI / 2
    party.receive({ type: 'horn', slot: 0, round: 1, sequence: 1 }, 'host', true, undefined)
    expect(partyPose).toHaveBeenCalledExactlyOnceWith(0)
    expect(feedback.handle).toHaveBeenCalledExactlyOnceWith({
      type: 'horn', volume: .75, direction: { right: expect.closeTo(0), forward: 1 },
    })
    expect(party.sendHorn()).toBe(true)
    expect(feedback.handle).toHaveBeenLastCalledWith({ type: 'horn', volume: 1 })
    tools.destroy()
    session.destroy()
    party.destroy()
  })

  it('switches from erase to brush in one tap, samples a custom color and restores the last stroke', () => {
    const { round, party } = hideGuest()
    const done = vi.fn()
    const view = paintPanel(round, 'blue', done)
    expect(view.querySelectorAll('.paint-colors button')).toHaveLength(12)
    action(view, 'paint-erase').click()
    action(view, 'paint-color').click()
    expect(action(view, 'paint-brush').getAttribute('aria-pressed')).toBe('true')
    round.sample = (_x, _y, pick) => pick('#012345')
    action(view, 'paint-pick').click()
    expect(view.hasAttribute('data-picking')).toBe(true)
    action(view, 'sample-arena').click()
    action(view, 'paint-fill').click()
    const painted = round.paints.get(1)
    expect(painted).toContain('012345')
    expect(view.querySelector('[data-color="#012345"]')).toBeTruthy()
    action(view, 'paint-camo').click()
    expect(round.paints.get(1)).not.toBe(painted)
    action(view, 'paint-undo').click()
    expect(round.paints.get(1)).toBe(painted)
    action(view, 'paint-undo').click()
    expect(round.paints.get(1)).toBe(EMPTY_PARTY_PAINT)
    action(view, 'paint-done').click()
    expect(done).toHaveBeenCalledOnce()
    round.destroy()
    party.destroy()
  })

  it('reveals surviving drivers only with the final snapshot', () => {
    const { round, finish, party } = hideGuest()
    const nearby = new NearbyRace(nearbyTransportStub(), () => true)
    const actions = { leave: vi.fn(), rematch: vi.fn() }
    const early = partyResults(nearby, round, actions)
    expect(early.element.querySelector('.party-reveal')).toBeNull()
    early.cleanup()
    finish()
    const final = partyResults(nearby, round, actions)
    expect(final.element.querySelector('.modal-title')?.textContent).toBe('Hiders win')
    expect(final.element.querySelector('.party-pin')?.textContent).toBe('A')
    expect(final.element.querySelector('.party-board .player')?.textContent).toContain('A · You')
    action(final.element, 'nearby-leave-room').click()
    expect(actions.leave).toHaveBeenCalledOnce()
    final.cleanup()
    nearby.destroy()
    round.destroy()
    party.destroy()
  })
})
