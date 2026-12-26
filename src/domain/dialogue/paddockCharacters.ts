import type { DialogueCharacter } from './story.js'

export const paddockCharacters = {
	'starter:street-racer': {
		bio: 'He grins like the city owes him a rematch, then taps a checkerboard rhythm on the toolbox.',
		prompts: [
			'Ready to make it count?',
			'What lit the fuse?',
			'Doubting the whole plan?',
			'Final answer, or encore?',
		],
	},
	'starter:precision-driver': {
		bio: 'She folds every note into exact quarters and labels the edges with a ruler-straight pencil.',
		prompts: [
			'What’s your next marker?',
			'Which detail went wrong?',
			'Need a smaller first step?',
			'Was that in the notes?',
		],
	},
	'starter:rally-mechanic': {
		bio: 'He keeps a warm lamp and a spare pair of dry socks in a kit packed with impossible neatness.',
		prompts: [
			'What should we tune next?',
			'Want a hand with it?',
			'Could a fresh start help?',
			'Need a tiny wrench?',
		],
	},
	'starter:drift-queen': {
		bio: 'She collects glittery stickers for her helmet and gives each one a ridiculous victory name.',
		prompts: [
			'Ready to stir things up?',
			'Who stole your spark?',
			'Want to blame the cones?',
			'Should I print that quote?',
		],
	},
	'starter:ice-cold-pro': {
		bio: 'He speaks softly, checks every latch twice, and keeps a pocket notebook free of wasted words.',
		prompts: [
			'What’s your cleanest cue?',
			'Which part needs work?',
			'Can we simplify it?',
			'That your official report?',
		],
	},
	'starter:rebel': {
		bio: 'She patches her jacket with green thread and never leaves a blank spot without a plan.',
		prompts: [
			'What rule are we bending?',
			'Who got under your skin?',
			'Want to leave it blank?',
			'Was that your alibi?',
		],
	},
	'starter:veteran': {
		bio: 'He remembers every tool by its handle shape and tells stories with a dry little half-smile.',
		prompts: [
			'What’s worth keeping?',
			'Which bit needs fixing?',
			'Seen a rougher day?',
			'Should I write that down?',
		],
	},
	'starter:rally-specialist': {
		bio: 'She calls every plan in crisp, ringing phrases and keeps a lucky red pencil behind one ear.',
		prompts: [
			'What’s the call, driver?',
			'Want that louder?',
			'Try one clear step?',
			'That the official note?',
		],
	},
} satisfies Record<string, DialogueCharacter>
