import bankData from './dialogueBank.json'
import { CAR_SPECS } from '../config.js'
import { CAR_IDS } from '../carId.js'
import { playerStoryIds, storyById } from './catalog.js'
import { BUNDLED_RACERS, driverId, starterDrivers } from './identity.js'
import type { PlayerDialogueFact } from './playerMemory.js'
import { personalizedStory } from './playerStories.js'
import { TONES, type Tone } from './story.js'

export const STATE_BUCKETS = [
	'weekly_cup_win',
	'weekly_cup_loss',
	'ghost_loss',
	'ghost_win',
	'neutral_banter',
] as const
export type DialogueStateBucket = (typeof STATE_BUCKETS)[number]

export const SLOT_NAMES = ['course', 'car', 'rank', 'entrants', 'time'] as const
export type DialogueSlot = (typeof SLOT_NAMES)[number]

export interface DialogueBankEntry {
	readonly id: string
	readonly racerId: string
	readonly intention: Tone
	readonly stateBucket: DialogueStateBucket
	readonly slotsRequired: readonly DialogueSlot[]
	readonly tags: readonly string[]
	readonly text: string
}

export interface RecentBankReply {
	readonly id: string
	readonly text: string
	readonly topics: readonly string[]
}

export interface SelectBankReplyInput {
	readonly racerId: string
	readonly storyId: string
	readonly intention: Tone
	readonly fact?: PlayerDialogueFact
	readonly car?: string
	readonly recent: readonly RecentBankReply[]
	readonly draw: () => number
}

export interface SelectedBankReply {
	readonly id: string
	readonly text: string
	readonly topics: readonly string[]
}

const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/
const SAFE_VALUE = /^[\p{L}\p{M}\p{N} '’-]+$/u
const PLACEHOLDER = /\{([a-z]+)\}/g
const BANNED_CLICHES = [
	"i'm sorry",
	'i apologize',
	"that's a great",
	'here is',
	"you're welcome!",
	"i'm glad you're happy",
]
const BRACES_PER_SLOT = 2
const MAX_SLOT_LENGTH = 40
const TIME_DECIMALS = 2
const PODIUM_SIZE = 3
const MIN_TEMPLATE_LENGTH = 40
const MAX_TEMPLATE_LENGTH = 85
const MIN_RENDERED_LENGTH = 40
const MAX_RENDERED_LENGTH = 90
const RECENT_ID_LIMIT = 50
const RECENT_TOPIC_LIMIT = 3
const NGRAM_HISTORY_LIMIT = 8
const NGRAM_SIZE = 4

const KNOWN_RACERS = new Set([
	...Object.values(BUNDLED_RACERS),
	...starterDrivers.map((driver) => driver.id),
])
const CAR_LABELS = new Set<string>(CAR_IDS.map((car) => CAR_SPECS[car].name))

type SlotValues = Partial<Record<DialogueSlot, string>>
type BankKey = string

function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isStateBucket(value: unknown): value is DialogueStateBucket {
	return STATE_BUCKETS.some((bucket) => bucket === value)
}

function isTone(value: unknown): value is Tone {
	return TONES.some((tone) => tone === value)
}

function isSlot(value: unknown): value is DialogueSlot {
	return SLOT_NAMES.some((slot) => slot === value)
}

function normalized(text: string): string {
	return text.toLowerCase().replace(/[’]/g, "'")
}

function oneSentence(text: string): boolean {
	return text.trim() === text && !text.includes('\n') && /[.!?]$/.test(text) &&
		(text.match(/[.!?]/g)?.length ?? 0) === 1
}

function isKnownTag(tag: string): boolean {
	if (/^topic:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag)) return true
	return /^story:[a-z0-9]+(?:-[a-z0-9]+)*$/.test(tag) &&
		storyById.has(tag.slice('story:'.length))
}

function validStoryState(storyId: string, state: DialogueStateBucket): boolean {
	const expected: Readonly<Record<string, DialogueStateBucket>> = {
		'player-cup-first': 'weekly_cup_win',
		'player-cup-place': 'weekly_cup_loss',
		'player-race-won-ghost': 'ghost_win',
		'player-race-lost-ghost': 'ghost_loss',
	}
	if (playerStoryIds.has(storyId)) return expected[storyId] === state
	return state === 'neutral_banter'
}

function templateIsValid(text: string, slots: readonly DialogueSlot[]): boolean {
	const placeholders = [...text.matchAll(PLACEHOLDER)].map((match) => match[1])
	const required = [...slots].sort()
	const present = [...new Set(placeholders)].sort()
	return placeholders.length === present.length &&
		JSON.stringify(required) === JSON.stringify(present) &&
		(text.match(/[{}]/g)?.length ?? 0) === placeholders.length * BRACES_PER_SLOT &&
		text.length >= MIN_TEMPLATE_LENGTH && text.length <= MAX_TEMPLATE_LENGTH &&
		oneSentence(text) &&
		!BANNED_CLICHES.some((phrase) => normalized(text).includes(phrase))
}

function hasEntryFields(raw: Record<string, unknown>): boolean {
	const required = ['id', 'racerId', 'intention', 'stateBucket', 'slotsRequired', 'tags', 'text']
	return Object.keys(raw).length === required.length && required.every((field) => Object.hasOwn(raw, field))
}

function validSlots(value: unknown): value is DialogueSlot[] {
	return Array.isArray(value) && value.length <= SLOT_NAMES.length &&
		value.every(isSlot) && new Set(value).size === value.length
}

function validTags(value: unknown): value is string[] {
	if (!Array.isArray(value) || !value.every(isString)) return false
	if (new Set(value).size !== value.length) return false
	return value.filter((tag) => tag.startsWith('topic:')).length > 0 &&
		value.filter((tag) => tag.startsWith('story:')).length === 1 &&
		value.every(isKnownTag)
}

function isString(value: unknown): value is string {
	return typeof value === 'string'
}

type EntryHeader = Pick<DialogueBankEntry, 'id' | 'racerId' | 'intention' | 'stateBucket'>

function validHeader(raw: Record<string, unknown>): raw is Record<string, unknown> & EntryHeader {
	const { id, racerId, intention, stateBucket } = raw
	return typeof id === 'string' && ID_PATTERN.test(id) &&
		typeof racerId === 'string' && KNOWN_RACERS.has(racerId) &&
		isTone(intention) && isStateBucket(stateBucket)
}

function decodeEntry(raw: unknown): DialogueBankEntry | undefined {
	if (!isRecord(raw) || !hasEntryFields(raw) || !validHeader(raw)) return undefined
	const { id, racerId, intention, stateBucket, slotsRequired, tags, text } = raw
	if (!validSlots(slotsRequired) || !validTags(tags) || typeof text !== 'string') return undefined
	if (!templateIsValid(text, slotsRequired)) return undefined
	const storyTag = tags.find((tag) => tag.startsWith('story:'))
	if (!storyTag || !validStoryState(storyTag.slice('story:'.length), stateBucket)) return undefined
	return { id, racerId, intention, stateBucket, slotsRequired, tags, text }
}

function indexBank(raw: unknown): {
	readonly bySelector: ReadonlyMap<BankKey, readonly DialogueBankEntry[]>
	readonly entries: readonly DialogueBankEntry[]
} {
	if (!Array.isArray(raw)) throw new Error('Dialogue bank must be a list.')
	const index = new Map<BankKey, DialogueBankEntry[]>()
	const ids = new Set<string>()
	const entries: DialogueBankEntry[] = []
	for (const item of raw) {
		const entry = decodeEntry(item)
		if (!entry || ids.has(entry.id)) throw new Error('Invalid or duplicate dialogue bank entry.')
		ids.add(entry.id)
		const storyId = entry.tags.find((tag) => tag.startsWith('story:'))?.slice('story:'.length) ?? ''
		if (!storyById.has(storyId)) throw new Error('Dialogue bank references an unknown story.')
		const key = selectorKey(entry.racerId, storyId, entry.intention, entry.stateBucket)
		const group = index.get(key)
		if (group) group.push(entry)
		else index.set(key, [entry])
		entries.push(entry)
	}
	return { bySelector: index, entries }
}

const indexedBank = indexBank(bankData)
const bankIndex = indexedBank.bySelector
export const dialogueBankEntries = indexedBank.entries

function cupState(fact: Extract<PlayerDialogueFact, { kind: 'cup' }>): DialogueStateBucket | undefined {
	if (!Number.isSafeInteger(fact.rank) || fact.rank < 1 ||
		!Number.isSafeInteger(fact.entrants) || fact.entrants < fact.rank ||
		!Number.isSafeInteger(fact.week) || fact.week < 1) return undefined
	if (fact.rank === 1) return 'weekly_cup_win'
	return fact.rank > PODIUM_SIZE ? 'weekly_cup_loss' : undefined
}

function validTime(value: number | undefined) {
	return value === undefined || (Number.isFinite(value) && value > 0)
}

function raceState(fact: Extract<PlayerDialogueFact, { kind: 'race' }>): DialogueStateBucket | undefined {
	if (!safeValue(fact.track) || !validTime(fact.seconds)) return undefined
	if (fact.outcome === 'won-ghost') return 'ghost_win'
	if (fact.outcome === 'lost-ghost') return 'ghost_loss'
	return undefined
}

function stateForFact(fact: PlayerDialogueFact): DialogueStateBucket | undefined {
	if (fact.kind === 'cup') return cupState(fact)
	if (fact.kind === 'race') return raceState(fact)
	return undefined
}

function matchesStory(input: SelectBankReplyInput): boolean {
	if (!input.fact) return !playerStoryIds.has(input.storyId)
	return personalizedStory(input.fact)?.id === input.storyId
}

function slotValues(fact: PlayerDialogueFact | undefined, car: string | undefined): SlotValues {
	const values: SlotValues = {}
	if (fact?.kind === 'race') values.course = fact.track
	if (fact?.kind === 'cup') {
		values.rank = String(fact.rank)
		values.entrants = String(fact.entrants)
	}
	if (fact?.kind === 'race' && fact.seconds !== undefined) {
		values.time = `${fact.seconds.toFixed(TIME_DECIMALS)} seconds`
	}
	if (car && CAR_LABELS.has(car) && safeValue(car)) values.car = car
	return values
}

function safeValue(value: string): boolean {
	return value.length <= MAX_SLOT_LENGTH && value.trim() === value &&
		SAFE_VALUE.test(value) && /[\p{L}\p{N}]/u.test(value)
}

function render(entry: DialogueBankEntry, values: SlotValues): string | undefined {
	let rendered = entry.text
	for (const slot of entry.slotsRequired) {
		const value = values[slot]
		if (!value) return undefined
		rendered = rendered.replace(`{${slot}}`, value)
	}
	return rendered.length >= MIN_RENDERED_LENGTH && rendered.length <= MAX_RENDERED_LENGTH
		? rendered
		: undefined
}

function words(text: string): readonly string[] {
	return text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []
}

function ngrams(text: string): ReadonlySet<string> {
	const tokens = words(text)
	const result = new Set<string>()
	for (let index = 0; index <= tokens.length - NGRAM_SIZE; index += 1) {
		result.add(tokens.slice(index, index + NGRAM_SIZE).join(' '))
	}
	return result
}

function repeatsRecentPhrase(text: string, recent: readonly RecentBankReply[]): boolean {
	const candidate = ngrams(text)
	return recent.slice(-NGRAM_HISTORY_LIMIT).some((entry) =>
		[...ngrams(entry.text)].some((phrase) => candidate.has(phrase)),
	)
}

function conflictsWithRecentTopic(entry: DialogueBankEntry, recent: readonly RecentBankReply[]): boolean {
	const topics = new Set(entry.tags.filter((tag) => tag.startsWith('topic:')))
	return recent.slice(-RECENT_TOPIC_LIMIT).some((reply) =>
		reply.topics.some((topic) => topics.has(topic)),
	)
}

function selectorKey(racerId: string, storyId: string, intention: Tone, state: DialogueStateBucket): BankKey {
	return `${racerId}|${storyId}|${intention}|${state}`
}

export function selectBankReply(input: SelectBankReplyInput): SelectedBankReply | undefined {
	const state = input.fact ? stateForFact(input.fact) : 'neutral_banter'
	if (!state || !matchesStory(input)) return undefined
	const racerId = driverId(input.racerId)
	if (!KNOWN_RACERS.has(racerId)) return undefined
	const candidates = bankIndex.get(selectorKey(racerId, input.storyId, input.intention, state)) ?? []
	const values = slotValues(input.fact, input.car)
	const recentIds = new Set(input.recent.slice(-RECENT_ID_LIMIT).map((item) => item.id))
	const eligible = candidates.flatMap((entry) => {
		if (recentIds.has(entry.id) || conflictsWithRecentTopic(entry, input.recent)) return []
		const text = render(entry, values)
		if (!text || repeatsRecentPhrase(text, input.recent)) return []
		return [{ id: entry.id, text, topics: entry.tags.filter((tag) => tag.startsWith('topic:')) }]
	})
	if (eligible.length === 0) return undefined
	const value = input.draw()
	if (!Number.isFinite(value) || value < 0 || value >= 1) return undefined
	return eligible[Math.floor(value * eligible.length)]
}
