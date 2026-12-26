import { CAR_IDS } from '../carId.js'
import { circuitCharacters } from './circuitCharacters.js'
import { cupCharacters } from './cupCharacters.js'
import { garageStories } from './garageStories.js'
import { BUNDLED_RACERS, driverId, starterDrivers } from './identity.js'
import { paddockCharacters } from './paddockCharacters.js'
import { playerStories } from './playerStories.js'
import { racingStories } from './racingStories.js'
import { starterStories } from './starterStories.js'
import type { DialogueCharacter, Story } from './story.js'

export const onTrack: readonly Story[] = [cupCharacters.green.signature, ...racingStories]
const cupStories = CAR_IDS.map((car) => cupCharacters[car].signature)
export const storyById: ReadonlyMap<string, Story> = new Map(
	[
		...racingStories,
		...garageStories,
		...Object.values(starterStories),
		...cupStories,
		...playerStories,
	].map((story) => [story.id, story]),
)

export const playerStoryIds: ReadonlySet<string> = new Set(
	playerStories.map((story) => story.id),
)

export const charactersById: Readonly<Record<string, DialogueCharacter>> = {
	...circuitCharacters,
	...paddockCharacters,
	...Object.fromEntries(
		CAR_IDS.map((car) => [BUNDLED_RACERS[car], cupCharacters[car]]),
	),
}

export function signatureStory(driver: string) {
	const identity = driverId(driver)
	const profile = starterDrivers.find((item) => item.id === identity)
	if (profile) return starterStories[profile.starter]
	const car = CAR_IDS.find((key) => BUNDLED_RACERS[key] === identity)
	return car ? cupCharacters[car].signature : undefined
}

export function characterForDriver(
	driver: string,
): DialogueCharacter | undefined {
	const identity = driverId(driver)
	const starter = starterDrivers.find((profile) => profile.id === identity)
	return charactersById[starter?.starter ?? identity]
}
