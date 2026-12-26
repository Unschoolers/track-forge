import type { RacerVoice } from '../contentStudio/racerPersonality.js'

export const TONES = [
	'optimistic',
	'angry',
	'pessimistic',
	'sarcastic',
] as const
export type Tone = (typeof TONES)[number]
export type Lines = readonly [string, string, string, string]

export interface DialogueCharacter {
	readonly bio: string
	/** Follow-up prompts in TONES order. */
	readonly prompts: Lines
}

export interface Story {
	readonly id: string
	readonly subject: string
	/** In VOICES order. All four drivers frame the same situation. */
	readonly open: Lines
	/** In TONES order, a response and a matching final line. */
	readonly replies: Lines
	readonly reactions: Lines
}

export interface Exchange {
	readonly story: string
	readonly voice: RacerVoice
	readonly recalled?: Tone
	readonly opening: string
	readonly choices: readonly {
		readonly tone: Tone
		readonly text: string
		readonly reaction: string
	}[]
}
