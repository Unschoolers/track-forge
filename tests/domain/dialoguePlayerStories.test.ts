import { describe, expect, it } from 'vitest'
import { composeExchange } from '@/domain/dialogue/conversation'
import { playerStoryIds, storyById } from '@/domain/dialogue/catalog'
import type { DialogueMemory } from '@/domain/dialogue/memory'
import type { PlayerDialogueFact } from '@/domain/dialogue/playerMemory'
import { personalizedStory, playerStories } from '@/domain/dialogue/playerStories'
import { TONES } from '@/domain/dialogue/story'

const facts: readonly PlayerDialogueFact[] = [
	{ kind: 'cup', rank: 1, entrants: 12, week: 3 },
	{ kind: 'cup', rank: 4, entrants: 12, week: 3 },
	{ kind: 'race', track: 'Moon Loop', outcome: 'won-ghost' },
	{ kind: 'race', track: 'Moon Loop', outcome: 'lost-ghost' },
	{ kind: 'race', track: 'Moon Loop', outcome: 'finished' },
	{ kind: 'race', track: 'Moon Loop', outcome: 'water' },
	{ kind: 'race', track: 'Moon Loop', outcome: 'abandoned' },
	{ kind: 'career', level: 6 },
]

const voices = ['cool', 'bold', 'mischief', 'sunny'] as const

function factAt(index: number): PlayerDialogueFact {
	const fact = facts.at(index)
	if (!fact) throw new Error('Expected a player fact fixture.')
	return fact
}

function memory(id: number, story: string, recalled?: DialogueMemory['recalled']): DialogueMemory {
	return {
		id: `00000000-0000-4000-8000-${String(id).padStart(12, '0')}`,
		at: id + 1,
		story,
		tone: 'optimistic',
		voice: 'cool',
		...(recalled ? { recalled } : {}),
	}
}

describe('player fact stories', () => {
	it('registers each fixed story and gives every fact a distinct voice greeting and four choices', () => {
		expect(playerStoryIds.size).toBe(playerStories.length)
		for (const story of playerStories) expect(storyById.get(story.id)).toEqual(story)

		for (const fact of facts) {
			const exchanges = voices.map((voice) =>
				composeExchange({ voice, topic: 'mixed' }, [], () => 0.99, '', fact),
			)
			expect(exchanges.every((exchange) => exchange.story.startsWith('player-'))).toBe(true)
			expect(new Set(exchanges.map((exchange) => exchange.opening)).size).toBe(voices.length)
			for (const exchange of exchanges) {
				expect(exchange.choices).toHaveLength(TONES.length)
				expect(exchange.choices.map((choice) => choice.tone)).toEqual(TONES)
				expect(exchange.choices.every((choice) => choice.text && choice.reaction)).toBe(true)
			}
		}
	})

	it('uses only the fact provided in personalized greetings', () => {
		const first = personalizedStory(factAt(0))
		const other = personalizedStory(factAt(1))
		const win = personalizedStory(factAt(2))
		const water = personalizedStory(factAt(5))
		const level = personalizedStory(factAt(7))
		expect(first?.open[0]).toContain('P1 of 12')
		expect(first?.open[0]).toContain('last Weekly Cup')
		expect(first?.open[0]).toContain('won')
		expect(other?.open[0]).toContain('P4 of 12')
		expect(other?.open[0]).not.toContain('won')
		expect(win?.open[0]).toContain('Moon Loop')
		expect(win?.open[0]).toContain('beat the ghost')
		expect(water?.open[0]).toContain('Water stopped')
		expect(level?.open[0]).toContain('level 6')
	})

	it('falls back to ordinary topic selection after the personalized story was used', () => {
		const fact = factAt(0)
		const personal = personalizedStory(fact)
		if (!personal) throw new Error('Expected a registered player fact story.')
		const exchange = composeExchange(
			{ voice: 'cool', topic: 'racing' },
			[memory(1, personal.id)],
			() => 0,
			'',
			fact,
		)
		expect(exchange.story).not.toBe(personal.id)
		expect(storyById.has(exchange.story)).toBe(true)
	})

	it('uses the same topic again after a newly observed race result', () => {
    const fact = { ...factAt(3), at: 100 }
    const personal = personalizedStory(fact)
    if (!personal) throw new Error('Expected personal story.')
    const exchange = composeExchange({ voice: 'cool', topic: 'racing' }, [memory(1, personal.id)], () => 0, '', fact)
    expect(exchange.story).toBe(personal.id)
  })

  it('does not recall personalized stories without their fact context', () => {
		const personal = personalizedStory(factAt(0))
		if (!personal) throw new Error('Expected a registered player fact story.')
		const history = [
			memory(1, personal.id),
			memory(2, 'snacks'),
			memory(3, 'garage-radio'),
			memory(4, 'paint-name'),
			memory(5, 'late-apex'),
		]
		const exchange = composeExchange({ voice: 'cool', topic: 'mixed' }, history, () => 0)
		expect(exchange.story).toBe('snacks')
		expect(exchange.recalled).toBe('optimistic')
		expect(exchange.opening).toContain('“Cookies. We can bake enough for all.”')
	})

	it('uses a normal exchange when no player fact is supplied', () => {
		const exchange = composeExchange({ voice: 'sunny', topic: 'garage' }, [], () => 0)
		expect(playerStoryIds.has(exchange.story)).toBe(false)
		expect(exchange.choices).toHaveLength(TONES.length)
	})
})
