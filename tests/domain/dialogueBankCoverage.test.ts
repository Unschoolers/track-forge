import { describe, expect, it } from 'vitest'
import { onTrack, signatureStory } from '@/domain/dialogue/catalog'
import { garageStories } from '@/domain/dialogue/garageStories'
import { dialogueBankEntries, selectBankReply, STATE_BUCKETS, type DialogueBankEntry, type DialogueStateBucket } from '@/domain/dialogue/dialogueBank'
import { BUNDLED_RACERS, starterDrivers } from '@/domain/dialogue/identity'
import type { PlayerDialogueFact } from '@/domain/dialogue/playerMemory'
import { TONES } from '@/domain/dialogue/story'

const RACERS = [...Object.values(BUNDLED_RACERS), ...starterDrivers.map((driver) => driver.id)]
const FIXTURES: Record<DialogueStateBucket, PlayerDialogueFact | undefined> = {
  weekly_cup_win: { kind: 'cup', rank: 1, entrants: 18, week: 4 },
  weekly_cup_loss: { kind: 'cup', rank: 8, entrants: 18, week: 4 },
  ghost_win: { kind: 'race', track: 'Moon Loop', outcome: 'won-ghost', seconds: 22.25 },
  ghost_loss: { kind: 'race', track: 'Moon Loop', outcome: 'lost-ghost', seconds: 22.25 },
  neutral_banter: undefined,
}

const COUNTERFACTUALS: Record<DialogueStateBucket, PlayerDialogueFact> = {
  weekly_cup_win: { kind: 'cup', rank: 8, entrants: 18, week: 4 },
  weekly_cup_loss: { kind: 'cup', rank: 1, entrants: 18, week: 4 },
  ghost_win: { kind: 'race', track: 'Moon Loop', outcome: 'lost-ghost', seconds: 22.25 },
  ghost_loss: { kind: 'race', track: 'Moon Loop', outcome: 'won-ghost', seconds: 22.25 },
  neutral_banter: { kind: 'cup', rank: 1, entrants: 18, week: 4 },
}

function storyFor(entry: DialogueBankEntry) {
  const tag = entry.tags.find((value) => value.startsWith('story:'))
  if (!tag) throw new Error(`Missing story tag on ${entry.id}`)
  return tag.slice('story:'.length)
}

function groupEntries() {
  const groups = new Map<string, DialogueBankEntry[]>()
  for (const entry of dialogueBankEntries) {
    const key = [entry.racerId, entry.stateBucket, entry.intention, storyFor(entry)].join('|')
    const group = groups.get(key)
    if (group) group.push(entry)
    else groups.set(key, [entry])
  }
  return groups
}

function expectedText(entry: DialogueBankEntry) {
  const values = {
    course: 'Moon Loop', car: 'Blue', rank: entry.stateBucket === 'weekly_cup_win' ? '1' : '8',
    entrants: '18', time: '22.25 seconds',
  }
  return entry.slotsRequired.reduce((text, slot) => text.replace(`{${slot}}`, values[slot]), entry.text)
}

function reachableNeutralStories(racer: string) {
  return new Set([...onTrack.map((story) => story.id), ...garageStories.map((story) => story.id), signatureStory(racer)?.id])
}

describe('full 20-racer authored bank', () => {
  it('has 50 entries for each driver, 10 per state with every tone', () => {
    expect(RACERS).toHaveLength(20)
    expect(dialogueBankEntries).toHaveLength(1000)
    for (const racer of RACERS) {
      const entries = dialogueBankEntries.filter((entry) => entry.racerId === racer)
      expect(entries, racer).toHaveLength(50)
      for (const bucket of STATE_BUCKETS) {
        const rows = entries.filter((entry) => entry.stateBucket === bucket)
        expect(rows, `${racer} ${bucket}`).toHaveLength(10)
        for (const tone of TONES) {
          const count = rows.filter((entry) => entry.intention === tone).length
          expect([2, 3], `${racer} ${bucket} ${tone}`).toContain(count)
        }
      }
      const neutral = entries.filter((entry) => entry.stateBucket === 'neutral_banter')
      expect(new Set(neutral.map(storyFor)).size, racer).toBeGreaterThanOrEqual(3)
      for (const entry of neutral) expect(reachableNeutralStories(racer).has(storyFor(entry)), entry.id).toBe(true)
    }
  })

  it('gives every driver concrete memory callbacks in each factual state', () => {
    const factualBuckets = STATE_BUCKETS.filter((bucket) => bucket !== 'neutral_banter')
    for (const racer of RACERS) {
      for (const bucket of factualBuckets) {
        const callbacks = dialogueBankEntries.filter((entry) =>
          entry.racerId === racer && entry.stateBucket === bucket &&
          entry.slotsRequired.some((slot) => slot !== 'car'),
        )
        expect(callbacks.length, `${racer} ${bucket}`).toBeGreaterThanOrEqual(2)
      }
    }
  })

  it('can render every row in its intended context, never a conflicting fact', () => {
    for (const group of groupEntries().values()) {
      group.forEach((entry, index) => {
        const fact = FIXTURES[entry.stateBucket]
        const input = {
          racerId: entry.racerId, storyId: storyFor(entry), intention: entry.intention,
          car: 'Blue', recent: [], draw: () => (index + 0.5) / group.length,
        }
        const selected = selectBankReply({ ...input, ...(fact ? { fact } : {}) })
        expect(selected?.id, entry.id).toBe(entry.id)
        expect(selected?.text, entry.id).toBe(expectedText(entry))
        expect(selected?.text, entry.id).not.toMatch(/[{}]/)
        expect(selectBankReply({ ...input, fact: COUNTERFACTUALS[entry.stateBucket] }), entry.id).toBeUndefined()
      })
    }
  })

  it('does not ship duplicated normalized reply text', () => {
    const normalized = dialogueBankEntries.map(({ text }) => text.normalize('NFKC').toLowerCase()
      .replace(/\{[a-z]+\}/g, ' slot ').match(/[\p{L}\p{N}]+/gu)?.join(' '))
    expect(new Set(normalized).size).toBe(dialogueBankEntries.length)
  })
})
