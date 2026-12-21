import { expect, it } from 'vitest'
import { FORGE_PASS, forgeSpinSourceId } from '../../../../src/domain/progression/forgePass.js'
import { newSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { SLEIGH_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { advanceForgePassFromCup, createProgress, publicProgress } from '../../src/progression/progress.js'
import { applySpin } from '../../src/progression/forgeSpin.js'
import { progressionRewardGrants } from '../../src/progression/progressionRewardGrants.js'

const WEEK_MS = 7 * 86_400_000
const FIRST_WEEK = 20843
const FIRST_ID = 'a2d5c52b-4f05-4d80-9fa1-84a1f093a1ca'
const SECOND_ID = 'b2d5c52b-4f05-4d80-9fa1-84a1f093a1ca'

function definition(id = FIRST_ID, offset = 0): SeasonDefinition {
  const base = newSeason(id)
  const startsAt = FORGE_PASS.endsAt + offset * WEEK_MS
  return { ...base, revision: 1, title: 'Circuit', startsAt, endsAt: startsAt + 4 * WEEK_MS,
    weeks: Array.from({ length: 4 }, (_, index) => FIRST_WEEK + (offset + index) * 7), advanced: false,
    welcome: { kind: 'reaction', id: 'happy-santa' },
    free: base.free.map((_, index) => index === 1 ? { kind: 'card', car: 'blue', rarity: 'Common' } :
      index === 2 ? { kind: 'sleigh' } : { kind: 'spin' }) }
}

it('grants the welcome and crossed published slots with their own identities', () => {
  const season = definition()
  const before = createProgress('player', season.startsAt)
  const after = advanceForgePassFromCup(before, FIRST_WEEK, season.startsAt, season)
  const grants = progressionRewardGrants(before, after, season.startsAt)
  expect(grants.map(grant => grant.sourceId)).toEqual([
    `forge-slot:${FIRST_ID}:0:founder`, `forge-slot:${FIRST_ID}:1:free`,
  ])
  expect(grants[0]?.items).toEqual([{ kind: 'reaction', rewardId: 'happy-santa', quantity: 1 }])
  expect(publicProgress(after).seasonPasses?.[0]?.season.id).toBe(FIRST_ID)
  expect(progressionRewardGrants(after, after, season.startsAt)).toEqual([])
})

it('keeps archived spins redeemable and grants cards and skins without touching Winter', () => {
  const season = definition()
  const before = createProgress('player', season.startsAt)
  const one = advanceForgePassFromCup(before, FIRST_WEEK, season.startsAt, season)
  const two = advanceForgePassFromCup(one, FIRST_WEEK + 7, season.startsAt, season)
  const three = advanceForgePassFromCup(two, FIRST_WEEK + 14, season.startsAt, season)
  expect(three.ownedOutfits).toContain(winterCardOutfit('blue', 'Common'))
  expect(three.sleighSkin).toBe('owned')
  expect(progressionRewardGrants(two, three, season.startsAt)[0]?.items).toEqual([
    { kind: 'skin', rewardId: SLEIGH_SKIN_ID, quantity: 1 },
  ])
  const spin = { seasonId: FIRST_ID, day: 1, lane: 'free' } as const
  const redeemed = applySpin(three, spin, 'green', () => 0)
  expect(redeemed.forgePass).toBeUndefined()
  expect(redeemed.seasonPasses?.[0]?.progress.spins).toHaveLength(1)
  expect(redeemed.ledger.balance).toBe(1)
  expect(forgeSpinSourceId(spin)).toContain(FIRST_ID)
  expect(applySpin(redeemed, spin, 'green', () => 0)).toBe(redeemed)
  expect(() => applySpin(three, { ...spin, lane: 'founder' }, 'green')).toThrow()
})

it('credits a verified Cup at most once across Winter and multiple published seasons', () => {
  const first = definition()
  const second = definition(SECOND_ID, 4)
  const initial = createProgress('player', FORGE_PASS.startsAt)
  const winter = advanceForgePassFromCup(initial, FIRST_WEEK, FORGE_PASS.startsAt)
  expect(advanceForgePassFromCup(winter, FIRST_WEEK, first.startsAt, first)).toBe(winter)
  const active = advanceForgePassFromCup(winter, FIRST_WEEK + 7, first.startsAt, first)
  expect(advanceForgePassFromCup(active, FIRST_WEEK + 7, second.startsAt, second)).toBe(active)
  const later = advanceForgePassFromCup(active, FIRST_WEEK + 14, second.startsAt, second)
  expect(later.seasonPasses?.map(pass => pass.season.id)).toEqual([FIRST_ID, SECOND_ID])
  expect(later.forgePass?.cups).toEqual([FIRST_WEEK])
})
