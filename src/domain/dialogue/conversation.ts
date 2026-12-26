import {
	type RacerPersonality,
	type RacerVoice,
	VOICES,
} from '../contentStudio/racerPersonality.js'
import { onTrack, playerStoryIds, signatureStory, storyById } from './catalog.js'
import { garageStories } from './garageStories.js'
import type { DialogueMemory } from './memory.js'
import type { PlayerDialogueFact } from './playerMemory.js'
import { personalizedStory } from './playerStories.js'
import {
	type Exchange,
	type Lines,
	type Story,
	TONES,
	type Tone,
} from './story.js'

const MOOD_STREAK = 3
const RECALL = { minimum: 4, guaranteed: 7, chance: .45, skipRecent: -2 }
const SIGNATURE_CHANCE = .2
const MOOD_CHANCE = .25
const REACTION_LIMIT = 85

type Draw = () => number
function pick<T>(list: readonly T[], draw: Draw): T {
	const item = list[Math.floor(draw() * list.length)]
	if (item === undefined) throw new Error('No dialogue line available.')
	return item
}

function line(lines: Lines, index: number): string {
	const text = lines[index]
	if (!text) throw new Error('Missing dialogue line.')
	return text
}

const forecast: Record<Tone, Lines> = {
	optimistic: [
		'That confidence is catching.',
		'Still on a roll, huh?',
		'Someone’s feeling invincible.',
		'I love that energy!',
	],
	angry: [
		'Still running hot?',
		'There’s that fire again.',
		'Should I hide the tools?',
		'Big breath. We’ve got this.',
	],
	pessimistic: [
		'Give yourself some credit.',
		'I’m betting on you anyway.',
		'You’re due for a plot twist.',
		'I’m still in your corner.',
	],
	sarcastic: [
		'Dry as ever.',
		'Save a little sass for the podium.',
		'I’ve got competition.',
		'You crack me up.',
	],
}

function streak(history: readonly DialogueMemory[]): Tone | undefined {
	const last = history.at(-1)
	if (history.length < MOOD_STREAK || !last) return undefined
	return history.slice(-MOOD_STREAK).every((entry) => entry.tone === last.tone)
		? last.tone
		: undefined
}

// A callback quotes an actual choice. The follow-up depends on the player's original mood.
const reconsider: Record<Tone, Lines> = {
	optimistic: [
		'I’m still all in!',
		'Stop testing me!',
		'I was a bit too confident.',
		'I was young. It was Tuesday.',
	],
	angry: [
		'I’ve cooled off. Let’s try again.',
		'And I meant every word!',
		'I probably went too far.',
		'Wow. Who let me near a mic?',
	],
	pessimistic: [
		'I think I can do it now.',
		'Enough! I’m done doubting myself.',
		'Still feels like a long shot.',
		'Well, look at me spreading joy.',
	],
	sarcastic: [
		'This time I’m serious. Let’s go!',
		'Can’t I make one joke?!',
		'Maybe it wasn’t that funny.',
		'My finest work. Frame it.',
	],
}
const followUp: Record<Tone, Lines> = {
	optimistic: [
		'That’s the answer I hoped for.',
		'Good. Put that confidence to work.',
		'Well, now we’re dangerous.',
		'I knew you had it in you!',
	],
	angry: [
		'Loud and perfectly clear.',
		'Now take that fire to the grid.',
		'Okay! Volume knob located.',
		'Heard you. I’m on your side.',
	],
	pessimistic: [
		'One thought doesn’t set your limit.',
		'I’ve seen worse odds. I’d still race.',
		'Guess I’ll bring the lucky socks.',
		'We can start over any time.',
	],
	sarcastic: [
		'I walked right into that one.',
		'Fine. You win this round.',
		'That one’s going on a bumper sticker.',
		'You got me laughing again!',
	],
}
const questions: Record<RacerVoice, Lines> = {
	cool: [
		'Still sure?',
		'Still heated?',
		'Still think so?',
		'Still stand by that?',
	],
	bold: [
		'Still that confident?',
		'Still fired up?',
		'Changed your mind yet?',
		'Was that a dare?',
	],
	mischief: [
		'Can I hold you to that?',
		'Should I duck?',
		'Ready to jinx it again?',
		'Can I quote you on that?',
	],
	sunny: [
		'Still feeling it?',
		'Feeling better today?',
		'Feeling any better about it?',
		'Still makes you smile?',
	],
}

function recall(
	history: readonly DialogueMemory[],
	draw: Draw,
): DialogueMemory | undefined {
	const since =
		history.length - history.findLastIndex((entry) => entry.recalled) - 1
	if (since < RECALL.minimum || (since < RECALL.guaranteed && draw() >= RECALL.chance)) return undefined
	const used = new Set(
		history.filter((entry) => entry.recalled).map((entry) => entry.story),
	)
	const candidates = history
		.slice(0, RECALL.skipRecent)
		.filter(
			(entry) =>
				!used.has(entry.story) &&
				storyById.has(entry.story) &&
				!playerStoryIds.has(entry.story),
		)
	return candidates.length ? pick(candidates, draw) : undefined
}

function callback(story: Story, mood: Tone, voice: RacerVoice): Exchange {
	const index = TONES.indexOf(mood)
	const quote = line(story.replies, index)
	const opening = `“${quote}” ${line(questions[voice], index)}`
	const choices = TONES.map((tone, i) => ({
		tone,
		text: line(reconsider[mood], i),
		reaction: line(followUp[tone], VOICES.indexOf(voice)),
	}))
	return { story: story.id, voice, opening, recalled: mood, choices }
}

function nextStory(
	personality: RacerPersonality,
	history: readonly DialogueMemory[],
	draw: Draw,
	driver: string,
) {
	const recent = new Set(history.map((entry) => entry.story))
	const signature = signatureStory(driver)
	if (
		signature &&
		!recent.has(signature.id) &&
		(!history.length || draw() < SIGNATURE_CHANCE)
	)
		return signature
	const unseenTrack = onTrack.filter((item) => !recent.has(item.id))
	const unseenGarage = garageStories.filter((item) => !recent.has(item.id))
	const exhausted = unseenTrack.length === 0 && unseenGarage.length === 0
	const track = exhausted ? onTrack : unseenTrack
	const garage = exhausted ? garageStories : unseenGarage
	const odds = { mixed: 0.5, racing: 0.82, garage: 0.18 }[personality.topic]
	const useTrack = !garage.length || (track.length > 0 && draw() < odds)
	return pick(useTrack ? track : garage, draw)
}

function unseenPersonalStory(
	fact: PlayerDialogueFact | undefined,
	history: readonly DialogueMemory[],
): Story | undefined {
	if (!fact) return undefined
	const story = personalizedStory(fact)
	return story && !history.some((entry) => entry.story === story.id && (fact.at === undefined || entry.at >= fact.at))
		? story
		: undefined
}

export function composeExchange(
	personality: RacerPersonality,
	history: readonly DialogueMemory[],
	draw: Draw,
	driver = '',
	fact?: PlayerDialogueFact,
): Exchange {
	const { voice } = personality
	const personal = unseenPersonalStory(fact, history)
	const past = personal ? undefined : recall(history, draw)
	const remembered = past && storyById.get(past.story)
	if (past && remembered) return callback(remembered, past.tone, voice)
	const story = personal ?? nextStory(personality, history, draw, driver)
	const index = VOICES.indexOf(voice)
	const mood = streak(history)
	const comment = mood && draw() < MOOD_CHANCE ? line(forecast[mood], index) : ''
	const choices = TONES.map((tone, i) => {
		const response = line(story.reactions, i)
		const reaction =
			tone === mood && comment && response.length + comment.length < REACTION_LIMIT
				? `${comment} ${response}`
				: response
		return { tone, text: line(story.replies, i), reaction }
	})
	return { story: story.id, voice, opening: line(story.open, index), choices }
}
