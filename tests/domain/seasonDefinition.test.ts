import { describe, expect, it } from 'vitest'
import { decodeSeasonDefinition, decodeSeasonRecord, newSeason, seasonReward, seasonSlots, validateSeason, winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { advanceForgeCupProgress, advanceForgeProgress, decodeForgeProgress, decodeForgeSpinBatch, forgeSpinCount, isForgeActive, isForgeSpin } from '@/domain/progression/forgePass'
import { decodeSeasonPasses, decodeSpinBatchRequest, decodeSpinRequest } from '@/domain/progression/seasonProgress'
import { ownsReaction, reactionEntitlement } from '@/domain/progression/reactionLoadout'
import { newQuestLedger, periodIds } from '@/domain/progression/quests'
import { seasonalFeatureRegistry } from '@/domain/progression/seasonalFeatureRegistry'

const DAY = 86_400_000
const ID = '12345678-1234-4234-8234-123456789abc'
const OTHER_ID = '12345678-1234-4234-8234-123456789def'
const start = winterSeason.endsAt
const firstWeek = (winterSeason.weeks.at(-1) ?? 0) + 7
function season(overrides: Partial<SeasonDefinition> = {}): SeasonDefinition {
  const spins = Array.from({ length: 20 }, () => ({ kind: 'spin' } as const))
  return { ...newSeason(ID), title: 'Spring', startsAt: start, endsAt: start + 28 * DAY,
    weeks: Array.from({ length: 4 }, (_, index) => firstWeek + index * 7),
    welcome: { kind: 'reaction', id: 'happy-santa' }, free: spins, founder: spins, ...overrides }
}

describe('season definitions', () => {
  it('roundtrips the immutable Winter schedule and rejects changes to it', () => {
    expect(decodeSeasonDefinition(winterSeason)).toEqual(winterSeason)
    expect(decodeSeasonDefinition({ ...winterSeason, title: 'Changed' })).toBeUndefined()
    expect(decodeSeasonDefinition({ ...winterSeason, revision: 1 })).toBeUndefined()
    expect(seasonReward(winterSeason, 0, 'founder')).toEqual({ kind: 'reaction', id: 'happy-santa' })
  })
  it('copies only spin slots and theme into an independent incomplete draft', () => {
    const draft = newSeason(ID)
    expect(draft).toMatchObject({ id: ID, revision: 0, title: '', startsAt: 0, endsAt: 0, weeks: [], welcome: null, theme: 'winter' })
    expect([...draft.free, ...draft.founder].filter(reward => reward?.kind === 'spin')).toHaveLength(30)
    expect([...draft.free, ...draft.founder].filter(reward => reward === null)).toHaveLength(10)
    expect(decodeSeasonRecord({ state: 'draft', definition: draft })?.definition).toEqual(draft)
    expect(validateSeason(draft).length).toBeGreaterThan(0)
  })
  it('validates publishability, overlaps and duplicate collectibles independently of draft decoding', () => {
    const valid = season()
    expect(validateSeason(valid)).toEqual([])
    expect(validateSeason(valid, [valid])).toEqual([])
    expect(validateSeason(valid, [season({ id: OTHER_ID })])).toContain('The season overlaps another published season.')
    const duplicate = season({ free: [{ kind: 'reaction', id: 'happy-santa' }, ...valid.free.slice(1)] })
    expect(decodeSeasonDefinition(duplicate)).toBeDefined()
    expect(validateSeason(duplicate)).toContain('A collectible can only appear once in a season.')
    expect(decodeSeasonDefinition({ ...valid, weeks: [firstWeek, firstWeek + 14] })).toBeUndefined()
    expect(decodeSeasonDefinition({ ...valid, endsAt: Number.MAX_SAFE_INTEGER })).toBeUndefined()
    expect(decodeSeasonDefinition({ ...valid, welcome: { kind: 'spin' } })).toBeUndefined()
    expect(decodeSeasonDefinition({ ...valid, free: [{ kind: 'card', car: 'pink', rarity: 'Common' }, ...valid.free.slice(1)] })).toBeUndefined()
  })
  it('requires enough reachable levels and reserves nominal Cup identities across seasons', () => {
    const short = season({ endsAt: start + 15 * DAY })
    expect(validateSeason(short)).toContain('The schedule cannot reach all 20 levels through daily quests and Cups.')
    expect(validateSeason(season({ endsAt: start + 15 * DAY + 1 }))).toEqual([])
    const later = season({ id: OTHER_ID, startsAt: start + 28 * DAY, endsAt: start + 56 * DAY })
    expect(validateSeason(later, [season()])).toContain('A Cup is assigned to another published season.')
    expect(validateSeason(later, [season()])).not.toContain('The season overlaps another published season.')
  })
  it('keeps welcome independent from the disabled second track', () => {
    const single = season({ advanced: false })
    expect(validateSeason(single)).toEqual([])
    expect(seasonSlots(single)).toHaveLength(21)
    expect(seasonReward(single, 0, 'founder')).toEqual(single.welcome)
    expect(seasonReward(single, 1, 'founder')).toBeUndefined()
    expect(forgeSpinCount({ seasonId: ID, days: [periodIds(start).daily], spins: [] }, true, single)).toBe(1)
  })
  it('registers published passes alongside the bundled season', () => {
    const registered = seasonalFeatureRegistry([], [season()]).filter(feature => feature.kind === 'forge-pass')
    expect(registered.map(feature => feature.id)).toEqual([winterSeason.id, ID])
  })
})

describe('season progress', () => {
  it('uses the selected season, bounds and daily evidence without crediting another season', () => {
    const current = season()
    const daily = newQuestLedger(start).daily
    const three = { ...daily, counts: { ...daily.counts, ghost: 1, finish: 3, win: 1 } }
    const complete = { ...three, featured: { drift: 1 } }
    expect(isForgeActive(start - 1, current)).toBe(false)
    expect(isForgeActive(current.endsAt, current)).toBe(false)
    const enrolled = advanceForgeProgress(undefined, three, start, current)
    expect(enrolled?.days).toEqual([])
    const pass = advanceForgeProgress(enrolled, complete, start, current)
    expect(pass?.seasonId).toBe(ID)
    expect(pass?.days).toEqual([daily.id])
    expect(advanceForgeProgress(pass, complete, start)).toBe(pass)
    expect(advanceForgeCupProgress(pass, firstWeek, start, current)?.cups).toEqual([firstWeek])
    expect(decodeForgeProgress(pass, false, current)).toEqual(pass)
    expect(decodeForgeProgress(pass)).toBeUndefined()
  })
  it('accepts evidence on partial final UTC dates', () => {
    const current = season({ startsAt: start + 1, endsAt: start + DAY + 1 })
    const progress = { seasonId: ID, days: [periodIds(start + DAY).daily], spins: [] }
    expect(decodeForgeProgress(progress, false, current)).toEqual(progress)
  })
  it('binds spins to actual enabled rewards after structural decoding', () => {
    const current = season({ advanced: false })
    const spin = { seasonId: ID, day: 1, lane: 'founder' } as const
    expect(decodeSpinRequest(spin)).toEqual(spin)
    expect(isForgeSpin(spin, current)).toBe(false)
    expect(isForgeSpin({ ...spin, lane: 'free' }, current)).toBe(true)
    expect(decodeSpinRequest({ ...spin, color: 'red' })).toBeUndefined()
    const batch = Array.from({ length: 10 }, (_, index) => ({ ...spin, lane: 'free', day: index + 1 }))
    expect(decodeSpinBatchRequest(batch)).toEqual(batch)
    expect(decodeForgeSpinBatch(batch, current)).toEqual(batch)
    expect(decodeSpinBatchRequest([...batch.slice(1), { ...batch[0], seasonId: OTHER_ID }])).toBeUndefined()
    expect(decodeSpinBatchRequest([...batch.slice(1), batch[1]])).toBeUndefined()
  })
  it('decodes pinned passes and derives reaction ownership only after the matching milestone', () => {
    const current = season()
    const progress = { seasonId: ID, days: [], spins: [] }
    const passes = [{ season: current, progress }]
    expect(decodeSeasonPasses(passes)).toEqual(passes)
    expect(decodeSeasonPasses([...passes, ...passes])).toBeUndefined()
    expect(decodeSeasonPasses([{ season: current, progress: { ...progress, seasonId: OTHER_ID } }])).toBeUndefined()
    expect(ownsReaction('happy-santa', reactionEntitlement({ seasonPasses: passes }))).toBe(true)
    expect(ownsReaction('cheeky-snowman', reactionEntitlement({ seasonPasses: passes }))).toBe(false)
  })
})
