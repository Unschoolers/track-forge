import { expect, it } from 'vitest'
import { FORGE_PASS, type ForgeProgress } from '../../../../src/domain/progression/forgePass.js'
import { periodIds } from '../../../../src/domain/progression/quests.js'
import { SLEIGH_SKIN_ID } from '../../../../src/domain/progression/vehicleSkins.js'
import { winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { createProgress, type PlayerProgress } from '../../src/progression/progress.js'
import { seasonRewardGrants } from '../../src/progression/seasonGrantProvenance.js'

const at = FORGE_PASS.startsAt
const player = createProgress('player', at)

function withLevel(level: number): PlayerProgress {
  const forgePass: ForgeProgress = {
    seasonId: FORGE_PASS.id, days: Array.from({ length: level }, (_, index) => periodIds(at).daily + index), spins: [],
  }
  return { ...player, forgePass }
}

function slot(day: number, lane: 'free' | 'founder') {
  return `forge-slot:${FORGE_PASS.id}:${day}:${lane}`
}

it('records the welcome reaction only on enrollment', () => {
  const enrolled = withLevel(0)
  expect(seasonRewardGrants(player, enrolled, at)).toMatchObject([{
    userId: 'player', sourceType: 'season-pass', sourceId: slot(0, 'founder'), seasonId: FORGE_PASS.id,
    grantedAt: at, isTest: false, items: [{ kind: 'reaction', rewardId: 'happy-santa', quantity: 1 }],
  }])
  expect(seasonRewardGrants(enrolled, enrolled, at)).toEqual([])
})

it('records canonical card bundles and separate spin rights for each earned lane', () => {
  const grants = seasonRewardGrants(withLevel(0), withLevel(1), at)
  expect(grants).toMatchObject([
    { sourceId: slot(1, 'free'), items: [{ kind: 'card', rewardId: winterCardOutfit('blue', 'Common'), quantity: 1 }] },
    { sourceId: slot(1, 'founder'), items: [{ kind: 'spin-right', rewardId: slot(1, 'founder'), quantity: 1 }] },
  ])
  expect(grants.every(grant => grant.grantedAt === at)).toBe(true)
})

it('captures every newly reached slot across a jump, including the final skin', () => {
  const grants = seasonRewardGrants(withLevel(0), withLevel(FORGE_PASS.levels), at)
  expect(grants).toEqual(expect.arrayContaining([
    expect.objectContaining({ sourceId: slot(4, 'founder'),
      items: [{ kind: 'card', rewardId: winterCardOutfit('blue', 'Legendary'), quantity: 1 }] }),
    expect.objectContaining({ sourceId: slot(10, 'free'),
      items: [{ kind: 'reaction', rewardId: 'cheeky-snowman', quantity: 1 }] }),
    expect.objectContaining({ sourceId: slot(FORGE_PASS.levels, 'founder'),
      items: [{ kind: 'skin', rewardId: SLEIGH_SKIN_ID, quantity: 1 }] }),
  ]))
  expect(new Set(grants.map(grant => grant.sourceId)).size).toBe(grants.length)
  expect(grants.some(grant => grant.items.some(item => item.kind === 'paint'))).toBe(false)
})

it('does not backfill existing levels or create grants on stale replays and spin redemption', () => {
  const before = withLevel(2)
  const pass = before.forgePass
  if (!pass) throw new Error('Missing test pass')
  const after = { ...before, forgePass: { ...pass, spins: [
    { seasonId: FORGE_PASS.id, day: 1, lane: 'founder' as const, color: 'red' as const },
  ] } }
  expect(seasonRewardGrants(before, after, at)).toEqual([])
  expect(seasonRewardGrants(before, withLevel(1), at)).toEqual([])
  expect(seasonRewardGrants(before, withLevel(3), at).every(grant =>
    grant.sourceId === slot(3, 'free') || grant.sourceId === slot(3, 'founder'))).toBe(true)
})

it('rejects changed season identities and never attributes another season to the current one', () => {
  const current = withLevel(1)
  if (!current.forgePass) throw new Error('Missing test pass')
  const other = { ...current, forgePass: { ...current.forgePass, seasonId: 'other-season' } }
  expect(seasonRewardGrants(player, other, at)).toEqual([])
  expect(seasonRewardGrants(other, current, at)).toEqual([])
  expect(seasonRewardGrants(current, other, at)).toEqual([])
})

it('keeps slot identity stable across timestamp changes and rejects cross-player comparisons', () => {
  const first = seasonRewardGrants(player, withLevel(1), at)
  const retry = seasonRewardGrants(player, withLevel(1), at + 1)
  expect(first.map(grant => grant.id)).toEqual(retry.map(grant => grant.id))
  expect(() => seasonRewardGrants(player, { ...withLevel(1), userId: 'other' }, at)).toThrow()
})
