import { describe, expect, it } from 'vitest'
import { DEFAULT_HIDE_SECONDS, HIDE_TIMES, initialParty, isHideSeconds, isPartyState, PartyReferee, type PartyMode, type PartyPoses } from '@/domain/party/rules'

const slots = [0, 1, 2]
function game(mode: PartyMode = 'hide', seed = 0) {
  const setup = { mode, seed, players: slots.length }
  return new PartyReferee(mode === 'hide' ? { ...setup, hideSeconds: 30 } : setup, slots)
}
function line(...points: number[]): PartyPoses {
  return slot => {
    const x = points[slot]
    return x === undefined ? undefined : { x, y: 0 }
  }
}

describe('Hide & Ride host referee', () => {
  it.each([[2, 60], [3, 75], [4, 90], [5, 105], [6, 105], [7, 120], [8, 120]])('scales a %i-car hunt to %i seconds', (players, hunt) => {
    const roster = Array.from({ length: players }, (_, i) => i)
    const referee = new PartyReferee({ mode: 'hide', players, seed: 0, hideSeconds: 30 }, roster)
    expect(referee.advance(29, roster, line(0, 0)).phase).toBe('hiding')
    expect(referee.advance(30, roster, line()).remaining).toBe(hunt)
    expect(referee.advance(30 + hunt, roster, line()).phase).toBe('finished')
  })

  it.each(HIDE_TIMES)('uses a %i-second host prep without changing the hunt duration', hideSeconds => {
    const round = new PartyReferee({ mode: 'hide', seed: 0, players: 3, hideSeconds }, slots)
    expect(round.state).toMatchObject({ phase: 'hiding', remaining: hideSeconds })
    expect(isPartyState(round.state)).toBe(true)
    expect(round.advance(hideSeconds - .25, slots, line())).toMatchObject({ phase: 'hiding', remaining: .25 })
    expect(round.advance(hideSeconds, slots, line())).toMatchObject({ phase: 'hunt', remaining: 75 })
    expect(round.advance(hideSeconds + 74.75, slots, line())).toMatchObject({ phase: 'hunt', remaining: .25 })
    expect(round.advance(hideSeconds + 75, slots, line())).toMatchObject({ phase: 'finished', remaining: 0 })
  })

  it('defaults omitted prep to 60 seconds and accepts only offered durations', () => {
    expect(DEFAULT_HIDE_SECONDS).toBe(60)
    expect(HIDE_TIMES).toEqual([30, 60, 90, 120])
    expect(HIDE_TIMES.every(isHideSeconds)).toBe(true)
    expect([undefined, null, '60', 0, 45, 60.5, 150, NaN, Infinity].some(isHideSeconds)).toBe(false)
    const round = new PartyReferee({ mode: 'hide', seed: 0, players: 3 }, slots)
    expect(round.state.remaining).toBe(60)
    expect(round.advance(59, slots, line())).toMatchObject({ phase: 'hiding', remaining: 1 })
    expect(round.advance(60, slots, line())).toMatchObject({ phase: 'hunt', remaining: 75 })
  })

  it('keeps hiders in the hunt when cars drive near, touch and pass through them', () => {
    const round = game()
    round.advance(30, slots, line(-36, 0, 400))
    round.advance(30.25, slots, line(0, 0, 400))
    expect(round.advance(30.5, slots, line(36, 0, 400))).toMatchObject({ phase: 'hunt', seekers: [0] })
    expect(round.state.scores.slice(0, 3)).toEqual([0, 0, 0])
  })

  it('catches only the tapped hider, recruits immediately and ends with the last catch', () => {
    const round = game()
    const positions = line(0, 400, 400)
    const tap = { slot: 0, target: 1, x: 436, y: 0 }
    round.advance(30, slots, positions)
    expect(round.tap({ ...tap, x: 436.01 }, positions)).toBe(false)
    expect(round.tap(tap, positions)).toBe(true)
    expect(round.state).toMatchObject({ phase: 'hunt', seekers: [0, 1] })
    expect(round.state.scores.slice(0, 3)).toEqual([15, 0, 0])
    const recruited = round.state
    expect(round.tap(tap, positions)).toBe(false)
    expect(round.state).toBe(recruited)
    expect(round.tap({ ...tap, slot: 1, target: 2 }, positions)).toBe(true)
    const end = round.state
    expect(end).toMatchObject({ phase: 'finished', remaining: 0, seekers: slots })
    expect(end.scores.slice(0, 3)).toEqual([15, 15, 0])
    expect(round.advance(100, slots, positions)).toBe(end)
  })

  it('grants points to the tapping seeker and preserves earlier hider points', () => {
    const round = game()
    const positions = line(0, 400, 40)
    for (let t = 30; t <= 31; t += .25) round.advance(t, slots, positions)
    expect(round.tap({ slot: 0, target: 1, x: 400, y: 0 }, positions)).toBe(true)
    expect(round.tap({ slot: 1, target: 2, x: 40, y: 0 }, positions)).toBe(true)
    expect(round.state.scores.slice(0, 3)).toEqual([15, 15, 2])
  })

  it('accepts taps only on the live hunt clock before timeout', () => {
    const round = game()
    const positions = line(0, 400, 500)
    const tap = { slot: 0, target: 1, x: 400, y: 0 }
    round.advance(29, slots, positions)
    expect(round.tap(tap, positions, 29.99)).toBe(false)
    const hunt = round.advance(30, slots, positions)
    for (const at of [29.99, 105, 105.01, NaN, Infinity]) expect(round.tap(tap, positions, at)).toBe(false)
    expect(round.state).toBe(hunt)
    expect(round.tap(tap, positions, 104.99)).toBe(true)
    const end = round.advance(105, slots, positions)
    expect(end).toMatchObject({ phase: 'finished', seekers: [0, 1] })
    expect(end.scores.slice(0, 3)).toEqual([15, 0, 20])
    expect(round.tap({ ...tap, target: 2, x: 500 }, positions)).toBe(false)
    expect(round.state).toBe(end)
  })

  it('rejects invalid slots, missing measurements and invalid tap coordinates', () => {
    const round = game()
    const positions = line(0, 2040, 500)
    const tap = { slot: 0, target: 1, x: 2040, y: 0 }
    const hunt = round.advance(30, [0, 1], positions)
    for (const patch of [{ slot: 1 }, { slot: 2 }, { slot: -1 }, { target: 0 }, { target: 2 }, { target: .5 },
      { x: 2049 }, { x: NaN }, { y: Infinity }]) {
      expect(round.tap({ ...tap, ...patch }, positions)).toBe(false)
    }
    for (const pose of [line(0), line(NaN, 2040), line(0, Infinity), (slot: number) => slot === 1 ? { x: 2040, y: 0 } : undefined]) {
      expect(round.tap(tap, pose)).toBe(false)
    }
    expect(round.state).toBe(hunt)
  })

  it('needs a full hunt second on the same hider, scoring and recruiting exactly once', () => {
    const round = game()
    const onTop = line(0, 0, 500)
    for (const t of [29, 29.75, 30, 30.25, 30.5, 30.75, 30.999]) {
      expect(round.advance(t, slots, onTop).seekers).toEqual([0])
    }
    expect(round.advance(31, slots, onTop).seekers).toEqual([0, 1])
    expect(round.tap({ slot: 0, target: 1, x: 0, y: 0 }, onTop)).toBe(false)
    for (let t = 31.25; t <= 32.25; t += .25) round.advance(t, slots, line(0, 500, 500))
    expect(round.state.phase).toBe('finished')
    expect(round.state.scores.slice(0, 2)).toEqual([15, 15])
  })

  it('starts over after separation, lost contact or a gap between host samples', () => {
    const round = game()
    const onTop = line(0, 0, 500)
    for (const t of [30, 30.25, 30.5, 30.75]) round.advance(t, slots, onTop)
    round.advance(30.8, slots, line(0, 20, 500))
    for (const t of [31, 31.25, 31.5, 31.75]) round.advance(t, slots, onTop)
    round.advance(31.8, slots, line(0))
    for (const t of [32, 32.25, 32.5, 32.75, 33.5, 33.75, 34, 34.25]) round.advance(t, slots, onTop)
    expect(round.state.seekers).toEqual([0])
    expect(round.advance(34.5, slots, onTop).seekers).toEqual([0, 1])
  })

  it('never combines different seekers’ time or counts a catch at the deadline', () => {
    const round = game()
    const positions = line(0, 500, 0)
    round.advance(103, slots, positions)
    expect(round.tap({ slot: 0, target: 1, x: 500, y: 0 }, positions)).toBe(true)
    for (let t = 103.25; t < 104; t += .25) round.advance(t, slots, positions)
    for (let t = 104; t <= 105; t += .25) round.advance(t, slots, line(500, 0, 0))
    expect(round.state).toMatchObject({ phase: 'finished', seekers: [0, 1] })
    expect(round.state.scores[1]).toBe(0)
    expect(round.state.scores[2]).toBeGreaterThanOrEqual(20)
  })

  it('pays whole parked seconds only, using the lower tier when the seeker moves', () => {
    const round = game()
    for (let t = 30; t <= 32; t += .25) {
      round.advance(t, slots, line(t === 30.25 ? -20 : 0, 90, 180))
    }
    expect(round.state.scores.slice(0, 3)).toEqual([0, 3, 1])
    expect(round.advance(31, slots, line(0, 0)).seekers).toEqual([0])
    expect(round.advance(Number.NaN, slots, line(0, 0)).phase).toBe('hunt')
  })

  it('resets when moving back and forth, when a pose is missing or after a frame gap', () => {
    const round = game()
    for (let n = 0; n <= 8; n++) round.advance(30 + n / 4, slots, line(0, 80 + n % 2 * 4, 80))
    expect(round.state.scores.slice(0, 3)).toEqual([0, 0, 4])
    round.advance(32.25, slots, line(0))
    for (let t = 32.5; t <= 33.25; t += .25) round.advance(t, slots, line(0, 80, 80))
    expect(round.advance(34, slots, line(0, 80, 80)).scores.slice(0, 3)).toEqual([0, 0, 4])
    const positions = line(0, 36, 80)
    round.advance(34.25, slots, positions)
    expect(round.tap({ slot: 0, target: 1, x: 36, y: 0 }, positions)).toBe(true)
    expect(round.state.scores.slice(0, 3)).toEqual([15, 0, 4])
  })

  it('reassigns a departed seeker and excludes disconnected slots even after reconnect', () => {
    const round = game('hide', 2)
    expect(round.state.seekers).toEqual([2])
    round.advance(30, [0, 1], line(0, 80, 0))
    expect(round.state.seekers).toEqual([0])
    const end = round.advance(105, slots, line(0, 80, 0))
    expect(end.slots).toEqual([0, 1])
    expect(end.scores.slice(0, 3)).toEqual([0, 20, 0])
  })
})

describe('Hot Potato host referee', () => {
  it('uses its own fuse clock and contact even when supplied a hide prep duration', () => {
    const round = new PartyReferee({ mode: 'potato', players: 3, seed: 0, hideSeconds: 120 }, slots)
    expect(round.state).toMatchObject({ phase: 'fuse', remaining: 90, carrier: 0 })
    const positions = line(0, 36, 200)
    expect(round.tap({ slot: 0, target: 1, x: 36, y: 0 }, positions)).toBe(false)
    expect(round.advance(1, slots, positions)).toMatchObject({ carrier: 1, remaining: 89 })
  })

  it('moves the fuse on contact, blocks an immediate return and keeps everyone playing', () => {
    const round = new PartyReferee({ mode: 'potato', players: 3, seed: 0, fuseRange: 'short' }, slots)
    expect(round.state.carrier).toBe(0)
    expect(round.advance(1, slots, line(0, 36, 2)).carrier).toBe(2)
    expect(round.advance(2.99, slots, line(0, 400, 0)).carrier).toBe(2)
    expect(round.advance(3, slots, line(0, 170, 20)).carrier).toBe(0)
    const blast = round.advance(8, slots, line(0, 0, 0))
    expect(blast).toMatchObject({ blast: 1, blastSlot: 0, carrier: 1, slots, phase: 'fuse' })
    expect(blast.scores.slice(0, 3)).toEqual([-1, 0, 0])
    expect(round.advance(9.99, slots, line(0, 0, 0)).carrier).toBe(1)
  })

  it('reproduces the entire round after a host stall and never scores after the deadline', () => {
    const a = game('potato', 123456)
    const b = game('potato', 123456)
    for (let t = 0; t <= 90; t += .25) {
      const state = a.advance(t, slots, line(0, 100, 200))
      expect(isPartyState(state)).toBe(true)
    }
    expect(b.advance(120, slots, line(0, 100, 200))).toEqual(a.state)
    expect(a.state).toMatchObject({ phase: 'finished', remaining: 0, fuse: 0, carrier: -1 })
    expect(a.state.scores.reduce((sum, value) => sum + value)).toBe(-a.state.blast)
    expect(a.advance(400, slots, line(0, 0, 0))).toBe(a.state)
  })

  it('reassigns a dropped carrier and accepts a historical blast from a departed slot', () => {
    const round = game('potato', 2)
    expect(round.advance(round.state.fuse, slots, line()).blastSlot).toBe(2)
    const next = round.advance(21, [0, 1], line())
    expect(next.slots).toEqual([0, 1])
    expect(isPartyState(next)).toBe(true)
    const other = game('potato', 2)
    expect(other.advance(1, [0, 1], line()).carrier).toBe(0)
  })
})

describe('Party snapshot boundaries', () => {
  it.each(['hide', 'potato'] as const)('terminates %s early when a room has one player left', mode => {
    const round = game(mode)
    const end = round.advance(10, [0], line(0))
    expect(end).toMatchObject({ phase: 'finished', slots: [0], scores: Array(8).fill(0) })
    expect(isPartyState(end)).toBe(true)
    expect(isPartyState({ ...end, phase: 'hunt', remaining: 1 })).toBe(false)
  })

  it('rejects invalid roster, timing, roles and unbounded scores', () => {
    const hide = initialParty({ mode: 'hide', seed: 0, players: 3 }, slots)
    expect(isPartyState(hide)).toBe(true)
    for (const patch of [
      { remaining: Infinity }, { remaining: 0 }, { remaining: 121 }, { scores: [0] },
      { scores: Array(8).fill(1.5) }, { scores: Array(8).fill(1e8) }, { seekers: [] },
      { seekers: [0, 0] }, { seekers: [3] }, { slots: [0, 0] }, { slots: [0, 8] },
      { carrier: 0 }, { mode: 'race' }, { phase: 'hunt', seekers: slots },
    ]) expect(isPartyState({ ...hide, ...patch })).toBe(false)
  })

  it('permits a bounded survivor map only for final hiders', () => {
    const round = game()
    const first = { slot: 1, x: 12, y: -4 }
    expect(isPartyState({ ...round.state, reveal: [first] })).toBe(false)
    const final = round.advance(105, slots, line(0, 80, -80))
    expect(isPartyState({ ...final, reveal: [first, { ...first, slot: 2 }] })).toBe(true)
    for (const reveal of [[first, first], [{ ...first, slot: 0 }], [{ ...first, slot: 4 }],
      [{ ...first, x: NaN }], [{ ...first, y: 4097 }], [null], false]) {
      expect(isPartyState({ ...final, reveal })).toBe(false)
    }
    const potato = game('potato').advance(90, slots, line())
    expect(isPartyState({ ...potato, reveal: [first] })).toBe(false)
  })
})
