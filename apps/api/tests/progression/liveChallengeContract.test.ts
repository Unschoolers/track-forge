import { describe, expect, it } from 'vitest'
import { decodeLiveChallenge, eventEndsAt } from '../../../../src/domain/progression/liveChallenge.js'
import { CAR_PALETTE, paintRarity } from '../../../../src/domain/progression/carPaint.js'
import { activityReceipt, decodeCasualActivity } from '../../src/progression/verifiedActivity.js'

const challenge = {
  objective: 'finish', car: 'red', target: 10, durationHours: 72,
  rewardColor: 'gold', rewardCount: 1,
} as const

describe('live challenge contract', () => {
  it('maps Red Fury to the exact Red Super rare can and a 72 hour window', () => {
    expect(decodeLiveChallenge(challenge)).toEqual(challenge)
    expect(CAR_PALETTE.red).toContain(challenge.rewardColor)
    expect(paintRarity('red', challenge.rewardColor)).toBe('Super rare')
    expect(eventEndsAt({ id: 'red', title: 'Red Fury', startsAt: 123, challenge })).toBe(259200123)
  })

  it.each([
    { target: 0 }, { target: 101 }, { durationHours: 721 }, { durationHours: 0.5 },
    { rewardCount: -1 }, { rewardCount: 101 }, { rewardColor: 'factory' },
    { car: 'purple' }, { objective: 'start' },
  ])('rejects invalid challenge settings %o', patch => {
    expect(decodeLiveChallenge({ ...challenge, ...patch })).toBeNull()
  })

  it('binds the car to a receipt without requiring a car from older clients', () => {
    const race = { kind: 'race', activities: ['finish'] }
    const decode = (event: unknown) => decodeCasualActivity({ id: 'race-1', occurredAt: 42, event }, 42)
    expect(decode(race).event).toEqual(race)
    expect(() => decode({ ...race, car: 'unknown' })).toThrow()
    const receipt = (car: string) => activityReceipt('player', decode({ ...race, car }), 42, true)
    expect(receipt('red').id).toBe(receipt('blue').id)
    expect(receipt('red').fingerprint).not.toBe(receipt('blue').fingerprint)
  })
})
