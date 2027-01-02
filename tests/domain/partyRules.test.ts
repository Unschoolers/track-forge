import { describe, expect, it } from 'vitest'
import { honkPoints, initialParty, isPartyState, PartyReferee, type PartyMode, type PartyPoses } from '@/domain/party/rules'

const slots = [0, 1, 2]
function game(mode: PartyMode = 'hide', seed = 0) {
  return new PartyReferee({ mode, seed, players: slots.length }, slots)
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
    const referee = new PartyReferee({ mode: 'hide', players, seed: 0 }, roster)
    expect(referee.advance(29, roster, line(0, 0)).phase).toBe('hiding')
    expect(referee.advance(30, roster, line()).remaining).toBe(hunt)
    expect(referee.advance(30 + hunt, roster, line()).phase).toBe('finished')
  })

  it('allows contact only during the hunt and recruits without same-tick cascades', () => {
    const round = game()
    const close = line(0, 36, 70)
    expect(round.honk(1, close)).toBe(0)
    expect(round.advance(29, slots, close).seekers).toEqual([0])
    expect(round.advance(30, slots, close).seekers).toEqual([0, 1])
    expect(round.honk(1, line(0, 60, 100))).toBe(0)
    const end = round.advance(31, slots, close)
    expect(end.phase).toBe('finished')
    expect(end.seekers).toEqual(slots)
    expect(end.scores.slice(0, 3)).toEqual([15, 15, 0])
    expect(round.advance(100, slots, close)).toBe(end)
  })

  it('grants the tag to the closest seeker and preserves earlier hider points', () => {
    const round = game()
    round.advance(30, slots, line(0, 30, 80))
    expect(round.honk(2, line(0, 30, 80))).toBe(10)
    const end = round.advance(31, slots, line(0, 30, 25))
    expect(end.scores.slice(0, 3)).toEqual([15, 15, 10])
  })

  it('uses synchronized horn time at both boundaries and applies an individual cooldown', () => {
    const round = game()
    const spread = line(0, 40, 400)
    round.advance(30, slots, spread)
    expect(round.honk(1, spread, 30.001)).toBe(10)
    expect(round.honk(2, spread, 30.001)).toBe(2)
    expect(round.honk(1, spread, 32)).toBe(0)
    round.advance(31.99, slots, spread)
    expect(round.honk(1, spread, 32.002)).toBe(10)
    expect(round.honk(1, spread, Infinity)).toBe(0)
    expect(round.honk(2, spread, 105)).toBe(0)
    round.advance(90, slots, spread)
    expect(round.honk(1, spread, 89.9)).toBe(0)
    expect(round.advance(105, slots, spread).scores.slice(0, 3)).toEqual([0, 40, 22])
  })

  it('rejects missing poses, contact, excessive distances and nonfinite signals', () => {
    for (const d of [0, 36, Infinity, Number.NaN, 450, 451]) expect(honkPoints(d)).toBe(0)
    const round = game()
    round.advance(30, slots, line(0))
    expect(round.honk(1, line(0))).toBe(0)
    expect(round.advance(32, slots, line(0)).seekers).toEqual([0])
    expect(round.honk(1, line(0, 449))).toBe(1)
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
    expect(round.advance(34.25, slots, line(0, 36, 80)).scores.slice(0, 3)).toEqual([15, 0, 4])
  })

  it('reassigns a departed seeker and excludes disconnected slots even after reconnect', () => {
    const round = game('hide', 2)
    expect(round.state.seekers).toEqual([2])
    round.advance(30, [0, 1], line(0, 80, 0))
    expect(round.state.seekers).toEqual([0])
    expect(round.honk(2, line(0, 80, 80))).toBe(0)
    const end = round.advance(105, slots, line(0, 80, 0))
    expect(end.slots).toEqual([0, 1])
    expect(end.scores.slice(0, 3)).toEqual([0, 20, 0])
  })
})

describe('Hot Potato host referee', () => {
  it('moves the fuse on contact, blocks an immediate return and keeps everyone playing', () => {
    const round = game('potato')
    expect(round.state.carrier).toBe(0)
    expect(round.advance(1, slots, line(0, 36, 2)).carrier).toBe(2)
    expect(round.advance(2.99, slots, line(0, 400, 0)).carrier).toBe(2)
    expect(round.advance(3, slots, line(0, 170, 20)).carrier).toBe(0)
    const blast = round.advance(8, slots, line(0, 0, 0))
    expect(blast).toMatchObject({ blast: 1, blastSlot: 0, carrier: 1, slots, phase: 'fuse' })
    expect(blast.scores.slice(0, 3)).toEqual([-1, 0, 0])
    expect(round.advance(9.99, slots, line(0, 0, 0)).carrier).toBe(1)
    expect(round.honk(1, line(0, 40, 400))).toBe(0)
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
    const next = round.advance(15, [0, 1], line())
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
