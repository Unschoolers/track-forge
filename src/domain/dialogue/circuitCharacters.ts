import type { DialogueCharacter } from './story.js'

export const circuitCharacters = {
	'starter:daredevil': {
		bio: 'You grin at ramps and score landings by how many cones stay upright.',
		prompts: [
			'Try the bigger jump next?',
			'Want to square that ramp?',
			'Take one small step?',
			'Should I alert the cones?',
		],
	},
	'starter:speed-demon': {
		bio: 'You hear every shift and treat a long straight like a starting gun.',
		prompts: [
			'Ready to go quicker?',
			'Want another shot?',
			'Need a pace car?',
			'Was that your victory speech?',
		],
	},
	'starter:rookie': {
		bio: 'You save a line in your notebook for every clean corner and cone feud.',
		prompts: [
			'Want to jot that down?',
			'Need a lap to cool off?',
			'Try one easy corner?',
			'Should I quote that?',
		],
	},
	'starter:underground-racer': {
		bio: 'You quietly host a basement racing league and always keep a spare seat for newcomers.',
		prompts: [
			'Want me to save you a seat?',
			'Should I dim the lights?',
			'Could we lower the stakes?',
			'Want a less formal invite?',
		],
	},
	'starter:strategist': {
		bio: 'You plan each lap like a puzzle, then color-code the wind as an excuse.',
		prompts: [
			'Plan a second approach?',
			'Want to revise the entry?',
			'Start with one turn?',
			'File that under wind?',
		],
	},
	'starter:champion': {
		bio: 'You keep one spot on your trophy shelf open for what comes next.',
		prompts: [
			'Ready to defend that call?',
			'Want to put that on record?',
			'Leave room for more?',
			'Did the mirror agree?',
		],
	},
	'starter:wildcard': {
		bio: 'You slip ridiculous dares into every challenge jar.',
		prompts: [
			'Can I put that in the jar?',
			'Shall we ban that corner?',
			'Want me to rig the draw?',
			'Do bow ties count as grip?',
		],
	},
	'starter:fearless-rookie': {
		bio: 'You wave first and greet every head-to-head like a new friend.',
		prompts: [
			'Want to wave again?',
			'Shall we shake out first?',
			'Could we take one breath?',
			'Should I write act four?',
		],
	},
} satisfies Record<string, DialogueCharacter>
