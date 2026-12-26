import { describe, expect, it } from 'vitest'
import { BUNDLED_RACERS } from '@/domain/dialogue/identity'
import { dialogueBankEntries, selectBankReply } from '@/domain/dialogue/dialogueBank'
import { playerStoryIds, storyById } from '@/domain/dialogue/catalog'
import type { RecentBankReply, SelectBankReplyInput } from '@/domain/dialogue/dialogueBank'
import type { PlayerDialogueFact } from '@/domain/dialogue/playerMemory'

const blue = BUNDLED_RACERS.blue

function select(overrides: Partial<SelectBankReplyInput> = {}) {
	return selectBankReply({
		racerId: blue,
		storyId: 'blue-counts-in-fours',
		intention: 'optimistic',
		recent: [],
		draw: () => 0,
		...overrides,
	})
}

describe('curated dialogue bank', () => {
	it('loads the bank with known racer IDs, stories, topics and stable row IDs', () => {
		expect(dialogueBankEntries).toHaveLength(1000)
		expect(new Set(dialogueBankEntries.map((entry) => entry.id)).size).toBe(dialogueBankEntries.length)
		for (const entry of dialogueBankEntries) {
			const storyTags = entry.tags.filter((tag) => tag.startsWith('story:'))
			expect(storyTags).toHaveLength(1)
			expect(storyById.has(storyTags[0]?.slice('story:'.length) ?? '')).toBe(true)
			expect(entry.tags.some((tag) => tag.startsWith('topic:'))).toBe(true)
			expect(entry.text.length).toBeGreaterThanOrEqual(40)
			expect(entry.text.length).toBeLessThanOrEqual(85)
		}
	})

	it('selects an exact neutral story and a fact-matched personalized row', () => {
		const neutral = select()
		expect(neutral?.id).toBe('blue-neutral-banter-optimistic-001')
		expect(neutral?.text).toContain('beat four')

		const cup: PlayerDialogueFact = { kind: 'cup', rank: 1, entrants: 12, week: 4 }
		const weekly = select({ storyId: 'player-cup-first', fact: cup })
		expect(weekly?.id).toBe('blue-weekly-cup-win-optimistic-001')
	})

	it('renders only verified course and time slots and rejects missing or unsafe values', () => {
		const fact: PlayerDialogueFact = {
			kind: 'race',
			track: 'Moon Loop',
			outcome: 'lost-ghost',
			seconds: 22.25,
		}
		const reply = select({
			storyId: 'player-race-lost-ghost',
			intention: 'optimistic',
			fact,
		})
		expect(reply?.text).toContain('22.25 seconds at Moon Loop')
		const withoutTime: PlayerDialogueFact = {
			kind: 'race',
			track: fact.track,
			outcome: fact.outcome,
		}
		const alternate = select({ storyId: 'player-race-lost-ghost', intention: 'optimistic', fact: withoutTime })
		expect(alternate?.id).not.toBe(reply?.id)
		if (alternate) {
			const entry = dialogueBankEntries.find(({ id }) => id === alternate.id)
			expect(entry?.slotsRequired).not.toContain('time')
		}
		expect(select({ storyId: 'player-race-lost-ghost', intention: 'optimistic', fact: { ...fact, track: 'Moon\nLoop' } })).toBeUndefined()
	})

	it('uses only real state mappings and rejects invalid cup facts', () => {
		const loss: PlayerDialogueFact = { kind: 'cup', rank: 4, entrants: 8, week: 2 }
		expect(select({ storyId: 'player-cup-place', fact: loss })).toBeDefined()
		expect(select({ storyId: 'player-cup-place', fact: { ...loss, rank: 0 } })).toBeUndefined()
		expect(select({ storyId: 'player-cup-place', fact: { ...loss, entrants: 3 } })).toBeUndefined()
		expect(select({ storyId: 'player-cup-first' })).toBeUndefined()
		expect(select({ storyId: 'player-career-level', fact: { kind: 'career', level: 6 } })).toBeUndefined()
	})

	it('requires a canonical racer and exact story ID', () => {
		expect(select({ racerId: 'unregistered-driver' })).toBeUndefined()
		expect(select({ storyId: 'player-race-won-ghost' })).toBeUndefined()
		expect(playerStoryIds.has('player-race-won-ghost')).toBe(true)
	})

	it('does not relax recent-ID, recent-topic or shared four-word cooldowns', () => {
		const selected = select()
		if (!selected) throw new Error('Expected the neutral pilot row.')
		const repeatedId: RecentBankReply = { id: selected.id, text: '', topics: [] }
		const repeatedTopic: RecentBankReply = { id: 'other-reply', text: '', topics: selected.topics }
		const repeatedPhrase: RecentBankReply = {
			id: 'other-reply',
			text: 'We can save beat four for unwinding before the bend.',
			topics: ['topic:unrelated'],
		}
		expect(select({ recent: [repeatedId] })?.id).not.toBe(selected.id)
		expect(select({ recent: [repeatedTopic] })?.topics.some((topic) => selected.topics.includes(topic))).not.toBe(true)
		expect(select({ recent: [repeatedPhrase] })?.id).not.toBe(selected.id)
	})

	it('rejects invalid random draws and never substitutes another story', () => {
		expect(select({ draw: () => 1 })).toBeUndefined()
		expect(select({ draw: () => Number.NaN })).toBeUndefined()
		expect(select({ racerId: BUNDLED_RACERS.red })).toBeUndefined()
	})
})
