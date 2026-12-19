import { FORGE_PASS } from '@/domain/progression/forgePass'
import { giftCandidates } from '@/domain/progression/giftCatalog'
import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { CAREER_REACTIONS, DEFAULT_REACTION_LOADOUT, decodeReactionLoadout, equippedReactions, ownsReaction, replaceReactionSlot } from '@/domain/progression/reactionLoadout'
import { decodeTrackChallengeEvent, isRaceReaction, RACE_REACTIONS } from '@/domain/progression/trackChallenge'

it('preserves the eight existing free reaction IDs and appends Career and Forge Pass reactions', () => {
  expect(Object.keys(RACE_REACTIONS)).toEqual([...DEFAULT_REACTION_LOADOUT, ...Object.keys(CAREER_REACTIONS), 'happy-santa', 'cheeky-snowman'])
  expect(RACE_REACTIONS).toMatchObject({ cool: '😎', taunt: '😜' })
  expect(isRaceReaction('cool')).toBe(true)
  expect(isRaceReaction('taunt')).toBe(true)
  expect(isRaceReaction('custom')).toBe(false)
})

it('uses committed pass milestones independently of Career XP, old levels, and local settings', () => {
  const veteran = { totalXp: 118000, legacyReactionLevel: 50 }
  const enrolled = { totalXp: 0, forgePass: { seasonId: FORGE_PASS.id, days: [], spins: [] } }
  const progress = { ...enrolled.forgePass, days: Array.from({ length: 10 }, (_, i) => i) }
  expect(ownsReaction('happy-santa', veteran)).toBe(false)
  expect(ownsReaction('happy-santa', enrolled)).toBe(true)
  expect(ownsReaction('cheeky-snowman', { ...veteran, forgePass: { ...progress, days: progress.days.slice(1) } })).toBe(false)
  expect(ownsReaction('cheeky-snowman', { totalXp: 0, forgePass: { ...progress, seasonId: 'other' } })).toBe(false)
  const ids = requireFixture(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 0, 'cheeky-snowman', { totalXp: 0, forgePass: progress }))
  expect(equippedReactions({ owner: 'one', ids }, 'one', enrolled)).toEqual(DEFAULT_REACTION_LOADOUT)
  expect(equippedReactions({ owner: 'one', ids }, 'two', { totalXp: 0, forgePass: progress })).toEqual(DEFAULT_REACTION_LOADOUT)
  const giftIds = giftCandidates().filter(candidate => candidate.kind === 'reaction').map(candidate => candidate.id)
  expect(giftIds).toEqual(Object.keys(CAREER_REACTIONS))
})

it.each(['cool', 'taunt', 'trash-talk', 'off-the-rails', 'happy-santa', 'cheeky-snowman'] as const)('roundtrips %s through challenge metadata decoding', reaction => {
  const event = { kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64), trackName: 'Rally',
    revision: 'b'.repeat(64), targetTime: 42, reaction }
  expect(decodeTrackChallengeEvent(event)).toEqual(event)
})

it('accepts optional previous target times only for genuine improvements', () => {
  const event = { kind: 'track-challenge', sender: 'Julien', senderKey: 'a'.repeat(64), trackName: 'Rally',
    revision: 'b'.repeat(64), targetTime: 42 }
  expect(decodeTrackChallengeEvent(event)).toEqual(event)
  expect(decodeTrackChallengeEvent({ ...event, previousTargetTime: 43.125 })).toEqual({ ...event, previousTargetTime: 43.125 })
  expect(decodeTrackChallengeEvent({ ...event, previousTargetTime: 86400 })).toEqual({ ...event, previousTargetTime: 86400 })
  for (const previousTargetTime of [42, 41, 0, -1, Infinity, NaN, '43', null, 86401, Number.MAX_VALUE]) {
    expect(decodeTrackChallengeEvent({ ...event, previousTargetTime })).toBeNull()
  }
})

it('unlocks at exact cumulative XP thresholds without a separate claim', () => {
  expect(ownsReaction('smile', { totalXp: 0 })).toBe(true)
  expect(ownsReaction('seriously', { totalXp: 5999 })).toBe(false)
  expect(ownsReaction('seriously', { totalXp: 6000 })).toBe(true)
  expect(ownsReaction('trash-talk', { totalXp: 117999 })).toBe(false)
  expect(ownsReaction('trash-talk', { totalXp: 118000 })).toBe(true)
})
it('replaces or swaps slots without duplicates and rejects locked reactions', () => {
  expect(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 1, 'seriously', { totalXp: 5999 })).toBeUndefined()
  const next = requireFixture(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 1, 'seriously', { totalXp: 6000 }))
  expect(next[1]).toBe('seriously')
  expect(next).toHaveLength(8)
  expect(new Set(next).size).toBe(8)
  const swapped = requireFixture(replaceReactionSlot(next, 0, 'seriously', { totalXp: 6000 }))
  expect(swapped.slice(0, 2)).toEqual(['seriously', 'kiss'])
})
it('never leaks another account loadout or permits locked reactions from saved preferences', () => {
  const ids = requireFixture(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 1, 'seriously', { totalXp: 6000 }))
  const saved = { owner: 'one', ids }
  expect(equippedReactions(saved, 'one', { totalXp: 6000 })).toEqual(ids)
  expect(equippedReactions(saved, 'one', { totalXp: 0 })).toEqual(DEFAULT_REACTION_LOADOUT)
  expect(equippedReactions(saved, 'two', { totalXp: 6000 })).toEqual(DEFAULT_REACTION_LOADOUT)
  expect(decodeReactionLoadout({ owner: 'one', ids: Array(8).fill('smile') })).toBeUndefined()
})

it('keeps previously unlocked reactions without giving new players legacy unlocks', () => {
  expect(ownsReaction('brake-failure', { totalXp: 8020 })).toBe(false)
  expect(ownsReaction('brake-failure', { totalXp: 8020, legacyReactionLevel: 10 })).toBe(true)
  expect(ownsReaction('overheated', { totalXp: 8020, legacyReactionLevel: 10 })).toBe(false)
  const ids = requireFixture(replaceReactionSlot(DEFAULT_REACTION_LOADOUT, 1, 'brake-failure', { totalXp: 8020, legacyReactionLevel: 10 }))
  expect(equippedReactions({ owner: 'one', ids }, 'one', { totalXp: 8020, legacyReactionLevel: 10 })).toEqual(ids)
  expect(equippedReactions({ owner: 'one', ids }, 'one', { totalXp: 8020 })).toEqual(DEFAULT_REACTION_LOADOUT)
})
