import type { CarId } from '../carId.js'
import type { DialogueCharacter, Story } from './story.js'

export const cupCharacters = {
	blue: {
		bio: 'She counts corners in fours and saves her driest jokes for the longest straights.',
		prompts: [
			'Would you still call it?',
			'Still worth the heat?',
			'Same odds today?',
			'Straight answer this time?',
		],
		signature: {
			id: 'blue-counts-in-fours',
			subject: 'the sweeper rhythm',
			open: [
				'I count through long sweepers. What rhythm would keep your hands steady?',
				'Long sweeper, no twitchy hands. What rhythm gets you through it?',
				'What rhythm keeps your hands from starting a drum solo in a long sweeper?',
				'I find a little rhythm in long bends. What would keep your hands steady?',
			],
			replies: [
				'One, two, three, four. Nice and even.',
				'Stop counting! It makes me tense.',
				'I’ll lose count halfway through.',
				'In fractions. Cars love homework.',
			],
			reactions: [
				'That’ll do. Leave the fourth beat for unwinding the wheel.',
				'Drop the numbers. A long breath gives your hands the same cue.',
				'Start again at one. Nobody’s grading you in the middle of the bend.',
				'Only if the car shows its work at the exit.',
			],
		},
	},
	red: {
		bio: 'She calls every warmup a rematch and flips a scuffed coin to pick the starting side.',
		prompts: [
			'Ready to back that up?',
			'Still got that fire?',
			'Ready to take it on now?',
			'Was that a challenge?',
		],
		signature: {
			id: 'red-inside-line',
			subject: 'the rematch grid',
			open: [
				'My rematch coin’s ready. How would you pick who starts on the inside?',
				'Rematch. I’ve got my coin ready, but how would you give out the inside?',
				'Two drivers and one inside slot. How do we decide without a committee?',
				'How should we choose who starts inside so our rematch feels fair?',
			],
			replies: [
				'Flip the coin. We both get a shot.',
				'Take turns! I’m sick of arguing.',
				'You pick. I’d lose the toss anyway.',
				'A jury of cones. Completely impartial.',
			],
			reactions: [
				'Call it before I toss. Once it lands, get in the car.',
				'We’ll swap after the first run. That settles both starts right now.',
				'Take the inside then. I’ve been wanting to try the outside line.',
				'Stack the jury all you like. Those cones are terrible at counting votes.',
			],
		},
	},
	green: {
		bio: 'She names her tire marks, treats every hairpin as an invitation, and keeps a camera handy.',
		prompts: [
			'Can I put that on a sticker?',
			'Do I hide the good mugs?',
			'Want to tempt fate again?',
			'Do I owe you a rimshot?',
		],
		signature: {
			id: 'sideways',
			subject: 'that hairpin dare',
			open: [
				'One hairpin. One clean slide. Think you can hold it?',
				'Bet you can’t take the whole hairpin sideways. Prove me wrong?',
				'Think you can take that hairpin sideways, hotshot?',
				'Want to try a little sideways magic on that hairpin?',
			],
			replies: [
				'Watch me nail it!',
				'Quit doubting me!',
				'I’ll just hit the wall again.',
				'Sure. Who needs doors?',
			],
			reactions: [
				'I’ll get the camera. Make it a good one.',
				'Okay, okay. I’ll let the tire marks do the talking.',
				'Start small. Even a little slide counts.',
				'Doors are just extra weight anyway.',
			],
		},
	},
	yellow: {
		bio: 'She knows the marshals by name and packs bright welcome bags for new paddock faces.',
		prompts: [
			'Still feel good about that?',
			'Did that get any easier?',
			'Want another shot at it?',
			'Still laughing about it?',
		],
		signature: {
			id: 'yellow-welcome-bag',
			subject: 'a paddock welcome',
			open: [
				'I make up a bag for new drivers. What’s worth putting in it?',
				'First day in the paddock. What goes in the bag to get a new driver started?',
				'I’m packing a welcome bag. What does a paddock rookie secretly need?',
				'I’m making a welcome bag for a new driver. What would make them feel at home?',
			],
			replies: [
				'A note. Tell them who they can ask.',
				'Name tags! I’m done with awkward hellos.',
				'A map. I’d probably get lost anyway.',
				'A medal for finding the right door.',
			],
			reactions: [
				'I’ll put my name on the note and draw a little arrow to my spot.',
				'I’ll make the tags big enough to read from the next bay.',
				'Let’s fold the map so the entrance shows first. I can meet them there.',
				'I’ll draw the medal next to the door on the map. First award of the day.',
			],
		},
	},
} satisfies Record<CarId, DialogueCharacter & { signature: Story }>
