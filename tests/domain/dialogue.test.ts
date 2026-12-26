import { describe, expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import {
	characterForDriver,
	charactersById,
	onTrack,
  playerStoryIds,
	signatureStory,
	storyById,
} from '@/domain/dialogue/catalog'
import { composeExchange } from '@/domain/dialogue/conversation'
import { garageStories } from '@/domain/dialogue/garageStories'
import {
	BUNDLED_RACERS,
	defaultPersonality,
	starterDrivers,
} from '@/domain/dialogue/identity'
import {
	type DialogueMemory,
	decodeMemories,
	MEMORY_LIMIT,
	mergeMemories,
} from '@/domain/dialogue/memory'
import { starterStories } from '@/domain/dialogue/starterStories'
import { type Story, TONES } from '@/domain/dialogue/story'
import { FORGE_PASS } from '@/domain/progression/winterEdition'

const allStories: readonly Story[] = [...storyById.values()]

function memory(id: number, story: string, at = id + 1): DialogueMemory {
	return {
		id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
		at,
		story,
		tone: TONES.at(id % TONES.length) ?? 'optimistic',
		voice: 'cool',
	}
}

describe('dialogue domain', () => {
	it('keeps every registered story complete and gives every identity a signature', () => {
		expect(new Set(allStories.map((story) => story.id)).size).toBe(
			allStories.length,
		)
		for (const story of allStories) {
			expect(story.id).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
			expect(story.subject.trim()).not.toBe('')
			for (const lines of [story.open, story.replies, story.reactions]) {
				expect(lines).toHaveLength(TONES.length)
				expect(lines.every((text) => text.trim().length > 0)).toBe(true)
			}
		}

		for (const driver of starterDrivers) {
			expect(signatureStory(driver.id)?.id).toBe(
				starterStories[driver.starter]?.id,
			)
			expect(characterForDriver(driver.id)).toBe(charactersById[driver.starter])
		}
		for (const car of CAR_IDS) {
			expect(signatureStory(BUNDLED_RACERS[car])?.id).toBeTruthy()
			expect(characterForDriver(BUNDLED_RACERS[car])?.prompts).toHaveLength(
				TONES.length,
			)
			expect(characterForDriver(`cup-${FORGE_PASS.id}-${car}`)).toEqual(
				characterForDriver(BUNDLED_RACERS[car]),
			)
		}
	})

	it('produces four callback choices for every recallable story and voice', () => {
		for (const story of allStories.filter(item => !playerStoryIds.has(item.id))) {
			for (const voice of ['cool', 'bold', 'mischief', 'sunny'] as const) {
				const history = Array.from({ length: 5 }, (_, index) =>
					memory(index, story.id),
				)
				const exchange = composeExchange(
					{ voice, topic: 'mixed' },
					history,
					() => 0,
				)
				expect(exchange.story).toBe(story.id)
				expect(exchange.opening).toContain(story.replies[0])
				expect(exchange.choices).toHaveLength(TONES.length)
				expect(exchange.choices.map((choice) => choice.tone)).toEqual(TONES)
				expect(
					exchange.choices.every(
						(choice) => choice.text.trim() && choice.reaction.trim(),
					),
				).toBe(true)
			}
		}
	})

	it('quotes a remembered choice and offers four callback choices', () => {
		const history = Array.from({ length: 5 }, (_, index) =>
			memory(index, 'snacks'),
		)
		const exchange = composeExchange(
			defaultPersonality('unknown-racer'),
			history,
			() => 0,
		)
		expect(exchange.story).toBe('snacks')
		expect(exchange.recalled).toBe(history[0]?.tone)
		expect(exchange.opening).toContain(storyById.get('snacks')?.replies[0])
		expect(exchange.choices.map((choice) => choice.tone)).toEqual(TONES)
		expect(exchange.choices).toHaveLength(4)
	})

	it('does not repeat a story while unseen track or garage stories remain', () => {
		const pool = [...onTrack, ...garageStories]
		const history: DialogueMemory[] = []
		const seen = new Set<string>()
		for (let index = 0; index < pool.length; index += 1) {
			const exchange = composeExchange(
				{ voice: 'cool', topic: 'mixed' },
				history,
				() => 0,
			)
			expect(seen.has(exchange.story)).toBe(false)
			seen.add(exchange.story)
			history.push({
				...memory(index, exchange.story, index + 1),
				recalled: 'optimistic',
			})
		}
		expect(seen.size).toBe(pool.length)
		expect(() =>
			composeExchange({ voice: 'cool', topic: 'mixed' }, history, () => 0),
		).not.toThrow()
	})

	it('merges memory by stable timestamp and retains only the newest fifty entries', () => {
		const merged = mergeMemories(
			Array.from({ length: MEMORY_LIMIT }, (_, index) =>
				memory(index, 'snacks'),
			),
			[memory(1, 'garage-radio', 200), memory(60, 'snacks', 201)],
		)
		expect(merged).toHaveLength(MEMORY_LIMIT)
		expect(merged[0]?.id).toBe(memory(1, 'snacks').id)
		expect(merged.at(-1)?.id).toBe(memory(60, 'snacks').id)
		expect(decodeMemories(merged)).toEqual(merged)
		expect(() =>
			decodeMemories([...merged, memory(61, 'snacks', 202)]),
		).toThrow('Invalid dialogue history')
	})
})
