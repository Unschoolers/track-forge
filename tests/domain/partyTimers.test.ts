import { describe, expect, it } from 'vitest'
import { initialParty, isPartyState, PartyReferee, type PartySetup } from '@/domain/party/rules'

const slots = [0, 1, 2]
const apart = (slot: number) => ({ x: slot * 300, y: 0 })
const durations = [30, 60, 90, 120] as const

describe('Hide & Ride round timers', () => {
  it.each(durations)('starts every selected hunt after exactly %i seconds of painting', hideSeconds => {
    for (const huntSeconds of durations) {
      const setup = { mode: 'hide', seed: 0, players: 3, hideSeconds, huntSeconds } as const
      const game = new PartyReferee(setup, slots)
      const end = hideSeconds + huntSeconds
      expect(game.state).toEqual(initialParty(setup, slots))
      expect(game.advance(hideSeconds - .25, slots, apart)).toMatchObject({ phase: 'hiding', remaining: .25 })
      expect(game.advance(hideSeconds, slots, apart)).toMatchObject({ phase: 'hunt', remaining: huntSeconds })
      expect(isPartyState(game.state)).toBe(true)
      expect(game.advance(end - .25, slots, apart)).toMatchObject({ phase: 'hunt', remaining: .25 })
      expect(game.tap({ slot: 0, target: 1, ...apart(1) }, apart, end)).toBe(false)
      expect(game.advance(end, slots, apart)).toMatchObject({ phase: 'finished', remaining: 0 })
      expect(game.state.scores.slice(0, 3)).toEqual([0, 20, 20])
    }
  })

  it('keeps the roster-based hunt when Auto is selected or timing is omitted', () => {
    const setup = { mode: 'hide', seed: 0, players: 3 } as const
    const original = new PartyReferee(setup, slots)
    const automatic = new PartyReferee({ ...setup, hideSeconds: 60, huntSeconds: 'auto' }, slots)
    expect(automatic.state.remaining).toBe(60)
    expect(automatic.advance(60, slots, apart)).toEqual(original.advance(60, slots, apart))
    expect(automatic.state).toMatchObject({ phase: 'hunt', remaining: 75 })
  })
})

const ranges = [
  { fuseRange: 'short', minimum: 8, maximum: 13 },
  { fuseRange: 'normal', minimum: 14, maximum: 20 },
  { fuseRange: 'long', minimum: 21, maximum: 30 },
] as const

function checkBlasts(setup: PartySetup, minimum: number, maximum: number) {
  const game = new PartyReferee(setup, slots)
  const end = game.state.remaining
  let elapsed = 0
  while (elapsed < end) {
    const { fuse, blast, carrier } = game.state
    expect(isPartyState(game.state)).toBe(true)
    expect(Number.isInteger(fuse)).toBe(true)
    expect(fuse).toBeGreaterThanOrEqual(minimum)
    expect(fuse).toBeLessThanOrEqual(maximum)
    elapsed += fuse
    expect(elapsed).toBeLessThanOrEqual(end)
    const before = game.advance(elapsed - .25, slots, apart)
    expect(before).toMatchObject({ phase: 'fuse', blast, fuse: .25 })
    expect(isPartyState(before)).toBe(true)
    const next = game.advance(elapsed, slots, apart)
    expect(next).toMatchObject({ blast: blast + 1, blastSlot: carrier, remaining: end - elapsed })
  }
  expect(game.state).toMatchObject({ phase: 'finished', carrier: -1, fuse: 0, remaining: 0 })
  expect(isPartyState(game.state)).toBe(true)
  const stalled = new PartyReferee(setup, slots)
  expect(stalled.advance(end + 10, slots, apart)).toEqual(game.state)
}

describe('Hot Potato round timers', () => {
  it.each(ranges)('fits whole $fuseRange fuses into the round and detonates exactly at the deadline', ({ fuseRange, minimum, maximum }) => {
    for (const roundSeconds of durations) {
      for (const seed of [0, 1337, 0xffffffff]) {
        const setup = { mode: 'potato', seed, players: 3, roundSeconds, fuseRange } as const
        expect(initialParty(setup, slots).remaining).toBe(roundSeconds)
        checkBlasts(setup, minimum, maximum)
      }
    }
  })

  it('counts a genuine detonation exactly at the deadline once', () => {
    const game = new PartyReferee({ mode: 'potato', seed: 5, players: 3, roundSeconds: 30, fuseRange: 'long' }, slots)
    expect(game.state.fuse).toBe(30)
    expect(game.advance(30, slots, apart)).toMatchObject({ phase: 'finished', blast: 1, blastSlot: 2 })
    expect(game.advance(90, slots, apart).scores.slice(0, 3)).toEqual([0, 0, -1])
  })

  it('defaults to a 90-second round with a seeded normal fuse', () => {
    const setup = { mode: 'potato', seed: 123456, players: 3 } as const
    const original = new PartyReferee(setup, slots)
    const standard = new PartyReferee({ ...setup, roundSeconds: 90, fuseRange: 'normal' }, slots)
    expect(original.state.remaining).toBe(90)
    expect(original.state.fuse).toBeGreaterThanOrEqual(14)
    expect(original.state.fuse).toBeLessThanOrEqual(20)
    for (const time of [0, 15, 32, 55, 89.75, 90]) {
      expect(standard.advance(time, slots, apart)).toEqual(original.advance(time, slots, apart))
    }
  })
})
