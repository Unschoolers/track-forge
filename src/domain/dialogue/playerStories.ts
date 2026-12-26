import type { PlayerDialogueFact } from './playerMemory.js'
import type { Lines, Story } from './story.js'

function story(
	id: string,
	subject: string,
	replies: Lines,
	reactions: Lines,
): Story {
	return { id, subject, open: ['A new chapter.', 'Here we go!', 'Well, look at that.', 'Glad we can talk.'], replies, reactions }
}

export const playerStories: readonly Story[] = [
	story('player-cup-first', 'your first place in the Cup',
		['The crew gets the credit.', 'Run it back. I want another win.', 'I got lucky at the right time.', 'I’ll try not to let it go to my head.'],
		['They’ll like hearing that. I’ll tell them after the celebrations.', 'I’ll save a clean grid for the rematch.', 'You still had to be there to catch the chance.', 'Just save a shelf for the next trophy.']),
	story('player-cup-place', 'your Cup result',
		['I’m proud of the run we made.', 'Next week, I’m taking the top spot.', 'I could have done better.', 'The cones were clearly judging me.'],
		['A solid Cup. Start the next one with a clean first lap.', 'I’ll bring the coin for the starting side.', 'Check the sectors that cost you time before the next Cup.', 'They have excellent taste in drivers.']),
	story('player-race-won-ghost', 'your ghost race win',
		['That was a clean run.', 'I want another lap right now.', 'The ghost nearly had me.', 'I’m keeping the bragging rights.'],
		['That line looked smooth all the way through.', 'I’ll have the replay ready when you are.', 'Nearly is still a win. Take the moment.', 'I’ll put the bragging rights somewhere safe.']),
	story('player-race-lost-ghost', 'your ghost race',
		['I’m glad I finished the run.', 'One more try. I can catch them.', 'That gap looked bigger from the car.', 'The ghost had a very suspicious head start.'],
		['There’s a useful line in that run somewhere.', 'I’ll meet you at the start again.', 'A gap can shrink one corner at a time.', 'I checked. The ghost has no legs to start with.']),
	story('player-race-finished', 'your race finish',
		['I’m happy with that run.', 'Next time, I’m pushing harder.', 'I’ve got a few things to work on.', 'I finished and nobody asked for a speech.'],
		['Bank the finish and see if you can beat your time.', 'I’ll be there for the next start.', 'Pick one braking point to practice on the next lap.', 'A short speech is still a speech.']),
	story('player-race-water', 'your water stop',
		['I’m glad I got back to the road.', 'I’ll take another run at it.', 'That splash was bigger than expected.', 'The water can keep the car for a bit.'],
		['Back on the road is a good place to start.', 'I’ll keep the next route ready.', 'At least the track made an impression.', 'I’ll tell the car it’s not a boat.']),
	story('player-race-abandoned', 'your race',
		['I needed to call it there.', 'I’ll come back for another try.', 'That one got away from me.', 'The finish line and I took a rain check.'],
		['Knowing when to stop is part of racing, too.', 'We can start fresh when you’re ready.', 'One rough run does not decide the next one.', 'I’ll let the finish line know you’re busy.']),
	story('player-career-level', 'your driver level',
		['I’ve still got plenty to learn.', 'Let’s see what the next level brings.', 'I didn’t get here by accident.', 'I’m keeping the level-up quiet.'],
		['Keep chasing mastery stars and the next level will come.', 'I’ll meet you at the next milestone.', 'A clean finish earns progress even when you miss the podium.', 'I’ll only tell the whole paddock once.']),
]

const storiesById = new Map(playerStories.map((item) => [item.id, item]))

function cupOpenings(fact: Extract<PlayerDialogueFact, { kind: 'cup' }>): Lines {
	const result = `You finished P${fact.rank} of ${fact.entrants} in your last Weekly Cup.`
	return fact.rank === 1
		? [`${result} You won it! What was your secret?`, `${result} First place! What made the difference?`, `${result} Come on, champ. Share your secret!`, `${result} Congratulations! How did you do it?`]
		: [`${result} What would you change next time?`, `${result} Ready to chase the top spot?`, `${result} What held you up?`, `${result} What did you learn from it?`]
}

function raceOpenings(fact: Extract<PlayerDialogueFact, { kind: 'race' }>): Lines {
	const outcome = {
		'won-ghost': [`You beat the ghost at ${fact.track}.`, `Ghost beaten at ${fact.track}!`, `That ghost lost at ${fact.track}.`, `You got past the ghost at ${fact.track}!`],
		'lost-ghost': [`The ghost got you at ${fact.track}. Where did you lose time?`, `The ghost edged you out at ${fact.track}. Rematch?`, `The ghost beat you at ${fact.track}. Revenge lap?`, `The ghost was quicker at ${fact.track}. What would help?`],
		finished: [`You finished your race at ${fact.track}.`, `You brought the race home at ${fact.track}!`, `A finish at ${fact.track} is in the books.`, `You made it to the finish at ${fact.track}!`],
		water: [`Water stopped your run at ${fact.track}.`, `The water got in the way at ${fact.track}.`, `You hit water on the run at ${fact.track}.`, `Water cut your race short at ${fact.track}.`],
		abandoned: [`You left the race at ${fact.track}.`, `You called it at ${fact.track}.`, `Your run at ${fact.track} ended early.`, `You stepped away from the race at ${fact.track}.`],
	} satisfies Record<Extract<PlayerDialogueFact, { kind: 'race' }>['outcome'], Lines>
	return outcome[fact.outcome]
}

function openings(fact: PlayerDialogueFact): { readonly id: string; readonly open: Lines } {
	if (fact.kind === 'cup') return { id: fact.rank === 1 ? 'player-cup-first' : 'player-cup-place', open: cupOpenings(fact) }
	if (fact.kind === 'race') return { id: `player-race-${fact.outcome}`, open: raceOpenings(fact) }
	return {
		id: 'player-career-level',
		open: [
			`You’ve reached driver level ${fact.level}. Nice work.`,
			`Level ${fact.level}! You earned that one!`,
			`Driver level ${fact.level}. All that work paid off.`,
			`You’re at level ${fact.level} now. That calls for a little celebration.`,
		],
	}
}

export function personalizedStory(fact: PlayerDialogueFact): Story | undefined {
	const personalized = openings(fact)
	const registered = storiesById.get(personalized.id)
	return registered ? { ...registered, open: personalized.open } : undefined
}
