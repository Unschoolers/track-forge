// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { DEFAULT_PLAYER_IDENTITY } from '@/application/multiplayer/playerIdentity'
import { NearbyReactions, REACTION_VISIBLE_MS } from '@/application/multiplayer/nearbyReactions'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import type { RaceResult } from '@/application/race/raceSession'
import { createNearbyRaceResults } from '@/ui/modals/nearbyRaceModal'

type Racer = ReturnType<NearbyRace['standings']>[number]

function setup(outcome: RaceResult['outcome'] = 'finished', playerCount = 2, points?: number) {
  const local: Racer = { slot: 0, car: 'blue', identity: DEFAULT_PLAYER_IDENTITY,
    ...(points !== undefined ? { driftPoints: points } : {}), name: undefined, local: true, time: outcome === 'finished' ? 42 : null, left: false }
  const rival: Racer = { slot: 1, car: 'red', identity: DEFAULT_PLAYER_IDENTITY,
    name: undefined, local: false, time: undefined, left: false }
  const racers = [local, rival, ...Array.from({ length: playerCount - 2 }, (_, index): Racer => ({
    ...rival, slot: index + 2, name: `Racer ${index + 2}`, time: 50 + index,
  }))]
  let changed: () => void = () => undefined
  const nearby = {
    reactions: new NearbyReactions({
      state: () => ({ phase: 'racing', role: 'host', slot: 0, round: 0 }),
      finished: () => true, endpoints: () => ['guest'], now: () => 0, send: () => undefined,
    }),
    snapshot: () => ({ role: 'host', track: 'Test Rally', phase: 'racing',
      canRematch: rival.time !== undefined }),
    standings: () => [...racers].sort((a, b) => (b.driftPoints ?? -1) - (a.driftPoints ?? -1) || (a.time ?? Infinity) - (b.time ?? Infinity) || a.slot - b.slot),
    subscribe: (listener: () => void) => { changed = listener; return () => { changed = () => undefined } },
  } as unknown as NearbyRace
  const result: RaceResult = {
    outcome, mode: 'nearby', trackId: 'sample' as RaceResult['trackId'],
    trackName: 'Test Rally', playerPlace: 1, playerTime: local.time ?? null,
    newRecord: false, standings: [], highScores: [],
  }
  const modal = createNearbyRaceResults(nearby, result, {
    leave: () => undefined, race: () => undefined, selectTrack: () => undefined,
    downloadDiagnostics: async () => true,
  })
  return { view: modal.element, local, rival, racers, nearby, update: () => changed(), cleanup: modal.cleanup }
}

describe('nearby race result celebration', () => {
  it('waits for the final placing before awarding the same champion celebration as solo', () => {
    const { view, rival, update, cleanup } = setup()
    expect(view.querySelector('.modal-title')?.textContent).toBe('FINISHED')
    expect(view.querySelector('.nearby-results-track')?.textContent).toBe('Test Rally')
    expect(view.querySelector('.race-finish-time')?.textContent).toContain('00:42.000')
    expect(view.querySelector('[data-result-celebration]')).toBeNull()
    rival.time = 44
    update()
    expect(view.querySelector('.modal-title')?.textContent).toBe('VICTORY!')
    expect(view.querySelector('[data-result-celebration="victory"]')?.textContent).toContain('GOLD MEDAL')
    cleanup()
  })

  it('awards second place instead of an incorrect victory when a rival finishes faster', () => {
    const { view, rival, update, cleanup } = setup()
    rival.time = 38
    update()
    expect(view.querySelector('.modal-title')?.textContent).toBe('FINISHED 2ND')
    expect(view.querySelector('[data-medal="SILVER"]')?.textContent).toContain('SILVER MEDAL')
    expect(view.querySelector('[data-result-celebration="victory"]')).toBeNull()
    expect(view.textContent).toContain('+00:04.000 to winner')
    cleanup()
  })

  it('shows points and the score deficit when a slower rival banks more', () => {
    const { view, rival, update, cleanup } = setup('finished', 2, 1200)
    expect(view.querySelector('.race-finish-time')?.textContent).toBe('1200 PTS')
    rival.time = 44
    rival.driftPoints = 1500
    update()
    expect(view.querySelector('.modal-title')?.textContent).toBe('FINISHED 2ND')
    expect(view.querySelector('.nearby-results-margin')?.textContent).toBe('300 pts behind')
    expect(view.querySelector('.nearby-player-time')?.textContent).toBe('1500 pts')
    expect(view.querySelector('.nearby-player-car')?.textContent).toContain('00:44.000')
    cleanup()
  })

  it('does not award a medal when the local player fails to finish', () => {
    const { view, rival, update, cleanup } = setup('water')
    rival.time = 40
    update()
    expect(view.querySelector('.modal-title')?.textContent).toBe('SUNK')
    expect(view.querySelector('[data-medal]')).toBeNull()
    expect(view.querySelector('.race-finish-time')).toBeNull()
    cleanup()
  })

  it('separates long nearby racer labels from the live status', () => {
    const { view, local, update, cleanup } = setup()
    local.name = 'FreddieMercurycolosal42'
    local.time = undefined
    update()

    const row = view.querySelector('.nearby-player-tile.player')
    const name = row?.querySelector('.nearby-scoreboard-name')
    expect(view.classList.contains('nearby-race-results')).toBe(true)
    expect(name?.textContent).toContain('FreddieMercurycolosal42 (You)')
    expect(row?.lastElementChild?.textContent).toBe('RACING…')
    cleanup()
  })
})

it('keeps the live standings behind a touch action and restores the summary and focus on Back', () => {
  const { view, rival, update, cleanup } = setup()
  document.body.append(view)
  try {
    const open = view.querySelector<HTMLButtonElement>('[data-action="nearby-open-standings"]')
    const list = view.querySelector('.nearby-player-tiles')
    expect(list?.closest('[hidden]')).not.toBeNull()
    open?.click()
    expect(list?.closest('[hidden]')).toBeNull()
    expect(open?.closest('[hidden]')).not.toBeNull()
    expect(view.querySelectorAll('[role="dialog"]')).toHaveLength(1)
    const close = view.querySelector<HTMLButtonElement>('[data-action="nearby-close-standings"]')
    expect(document.activeElement).toBe(close)
    rival.time = 38
    update()
    expect(list?.firstElementChild?.getAttribute('data-slot')).toBe('1')
    close?.click()
    expect(list?.closest('[hidden]')).not.toBeNull()
    expect(document.activeElement).toBe(open)
    expect(view.querySelector('.modal-title')?.textContent).toBe('FINISHED 2ND')
  } finally {
    cleanup()
    view.remove()
  }
})

it('keeps all eight reaction stages attached to their racer across standings updates', () => {
  const { view, rival, nearby, update, cleanup } = setup('finished', 8)
  expect(view.querySelectorAll('.nearby-player-tile')).toHaveLength(8)
  const stage = view.querySelector('.nearby-reaction-stage[data-slot="1"]')
  nearby.reactions.receive({ type: 'reaction', slot: 1, round: 0, sequence: 1, reaction: 'angry' }, false, 1)
  const active = stage?.querySelector('.nearby-reaction-pop')
  expect(active).toBeTruthy()
  rival.time = 38
  update()
  expect(view.querySelector('.nearby-player-tile')?.getAttribute('data-slot')).toBe('1')
  expect(view.querySelector('.nearby-reaction-stage[data-slot="1"]')).toBe(stage)
  expect(stage?.querySelector('.nearby-reaction-pop')).toBe(active)
  expect(view.querySelector('.modal-footer .nearby-reaction-dock')).toBeTruthy()
  cleanup()
})

it('shows the latest reaction on the summary and clears it when its racer animation expires', () => {
  vi.useFakeTimers()
  const { view, nearby, cleanup } = setup('finished', 3)
  try {
    const activity = view.querySelector('.nearby-reaction-activity')
    expect(activity?.textContent).toBe('')
    nearby.reactions.receive({ type: 'reaction', slot: 1, round: 0, sequence: 1, reaction: 'angry' }, false, 1)
    expect(activity?.textContent).toBe('Player 2 reacted: angry')
    vi.advanceTimersByTime(500)
    nearby.reactions.receive({ type: 'reaction', slot: 2, round: 0, sequence: 1, reaction: 'smile' }, false, 2)
    vi.advanceTimersByTime(REACTION_VISIBLE_MS - 500)
    expect(activity?.textContent).toBe('Racer 2 reacted: smile')
    vi.advanceTimersByTime(500)
    expect(activity?.textContent).toBe('')
  } finally {
    cleanup()
    vi.useRealTimers()
  }
})

it('reuses a reaction stage without duplicating its idle topper when a slot returns', () => {
  const { view, rival, racers, update, cleanup } = setup()
  const stage = view.querySelector('.nearby-reaction-stage[data-slot="1"]')
  expect(stage?.querySelectorAll('.nearby-reaction-idle')).toHaveLength(1)
  racers.splice(1, 1)
  update()
  expect(view.querySelector('.nearby-player-tile[data-slot="1"]')).toBeNull()
  racers.push(rival)
  update()
  expect(view.querySelector('.nearby-reaction-stage[data-slot="1"]')).toBe(stage)
  expect(stage?.querySelectorAll('.nearby-reaction-idle')).toHaveLength(1)
  cleanup()
})
