import type { DialogueCharacter } from './story.js'

export const circuitCharacters = {
	'starter:daredevil': {
		bio: 'Copper-haired and grinning, this ramp-seeker scores landings by how many cones stay upright.',
		prompts: [
			'Try the bigger jump next?',
			'Want to square that ramp?',
			'Take one small step?',
			'Should I alert the cones?',
		],
	},
	'starter:speed-demon': {
		bio: 'Dark-haired and all ears, he hears every shift and treats a long straight like a starting gun.',
		prompts: [
			'Ready to go quicker?',
			'Want another shot?',
			'Need a pace car?',
			'Was that your victory speech?',
		],
	},
	'starter:rookie': {
		bio: 'Curly-haired and bright-eyed, this note-taker saves a line for every clean corner and cone feud.',
		prompts: [
			'Want to jot that down?',
			'Need a lap to cool off?',
			'Try one easy corner?',
			'Should I quote that?',
		],
	},
	'starter:underground-racer': {
		bio: 'A quiet basement-league host with blue-black hair, sharp glasses, and a spare seat for newcomers.',
		prompts: [
			'Want me to save you a seat?',
			'Should I dim the lights?',
			'Could we lower the stakes?',
			'Want a less formal invite?',
		],
	},
	'starter:strategist': {
		bio: 'Behind neat glasses, he plans each lap like a puzzle, then color-codes the wind as an excuse.',
		prompts: [
			'Plan a second approach?',
			'Want to revise the entry?',
			'Start with one turn?',
			'File that under wind?',
		],
	},
	'starter:champion': {
		bio: 'Golden-haired and crew-minded, she keeps one trophy-shelf spot open for what comes next.',
		prompts: [
			'Ready to defend that call?',
			'Want to put that on record?',
			'Leave room for more?',
			'Did the mirror agree?',
		],
	},
	'starter:wildcard': {
		bio: 'Smiling under a head of locs, they slip ridiculous dares into every challenge jar.',
		prompts: [
			'Can I put that in the jar?',
			'Shall we ban that corner?',
			'Want me to rig the draw?',
			'Do bow ties count as grip?',
		],
	},
	'starter:fearless-rookie': {
		bio: 'Red-haired and fearless, they wave first and greet every head-to-head like a new friend.',
		prompts: [
			'Want to wave again?',
			'Shall we shake out first?',
			'Could we take one breath?',
			'Should I write act four?',
		],
	},
} satisfies Record<string, DialogueCharacter>
