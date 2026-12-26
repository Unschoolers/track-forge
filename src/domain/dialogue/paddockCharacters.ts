import type { DialogueCharacter } from './story.js'

export const paddockCharacters = {
	'starter:street-racer': {
		bio: 'You grin like the city owes you a rematch, then tap a checkerboard rhythm on your toolbox.',
		prompts: [
			'Ready to make it count?',
			'What lit the fuse?',
			'Doubting the whole plan?',
			'Final answer, or encore?',
		],
	},
	'starter:precision-driver': {
		bio: 'You fold every note into exact quarters and label the edges with a ruler-straight pencil.',
		prompts: [
			'What’s your next marker?',
			'Which detail went wrong?',
			'Need a smaller first step?',
			'Was that in the notes?',
		],
	},
	'starter:rally-mechanic': {
		bio: 'You keep a warm lamp and a spare pair of dry socks in an impossibly neat kit.',
		prompts: [
			'What should we tune next?',
			'Want a hand with it?',
			'Could a fresh start help?',
			'Need a tiny wrench?',
		],
	},
	'starter:drift-queen': {
		bio: 'You collect glittery stickers for your helmet and give each one a ridiculous victory name.',
		prompts: [
			'Ready to stir things up?',
			'Who stole your spark?',
			'Want to blame the cones?',
			'Should I print that quote?',
		],
	},
	'starter:ice-cold-pro': {
		bio: 'You speak softly, check every latch twice and keep a pocket notebook free of wasted words.',
		prompts: [
			'What’s your cleanest cue?',
			'Which part needs work?',
			'Can we simplify it?',
			'That your official report?',
		],
	},
	'starter:rebel': {
		bio: 'You patch your jacket with green thread and never leave a blank spot without a plan.',
		prompts: [
			'What rule are we bending?',
			'Who got under your skin?',
			'Want to leave it blank?',
			'Was that your alibi?',
		],
	},
	'starter:veteran': {
		bio: 'You remember every tool by its handle shape and tell stories with a dry little half-smile.',
		prompts: [
			'What’s worth keeping?',
			'Which bit needs fixing?',
			'Seen a rougher day?',
			'Should I write that down?',
		],
	},
	'starter:rally-specialist': {
		bio: 'You call every plan in crisp, ringing phrases and keep a lucky red pencil behind one ear.',
		prompts: [
			'What’s the call, driver?',
			'Want that louder?',
			'Try one clear step?',
			'That the official note?',
		],
	},
} satisfies Record<string, DialogueCharacter>
