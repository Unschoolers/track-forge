import { CAR_IDS, type CarId } from '../carId.js'
import type { RacerPersonality, RacerVoice } from '../contentStudio/racerPersonality.js'
import { FORGE_PASS } from '../progression/winterEdition.js'

/** Existing Studio IDs for the Common portrait. All outfits, including Winter, share a driver. */
export const BUNDLED_RACERS: Readonly<Record<CarId, string>> = {
  blue: '9a1b852de11ff7f2901de16609d7c005',
  red: '62a96c5aeed83409e30a3f3ba4aac4df',
  green: '9dabe36e0e468ed0c7f69f0efe6e59f3',
  yellow: 'efce7f2990f02bd3deec1bdee669a43f',
}

export function driverId(id: string): string {
  const driver = CAR_IDS.find(car => id === `cup-${FORGE_PASS.id}-${car}`)
  return driver ? BUNDLED_RACERS[driver] : id
}

const voices: Record<CarId, RacerVoice> = { blue: 'cool', red: 'bold', green: 'mischief', yellow: 'sunny' }

interface StarterDriver extends RacerPersonality {
  readonly id: string
  readonly starter: string
}

// Pinned Content Studio identities. Never regenerate them when a driver gets new artwork.
export const starterDrivers: readonly StarterDriver[] = [
  { id: '437604a7926d6d8d215fb304bc70fdb6', starter: 'starter:street-racer', voice: 'bold', topic: 'mixed' },
  { id: '55507c75ba478bd2e213eee2f4f14538', starter: 'starter:precision-driver', voice: 'cool', topic: 'racing' },
  { id: '0b9c38162a93504cfad5c93a10f6c579', starter: 'starter:rally-mechanic', voice: 'sunny', topic: 'garage' },
  { id: '9efe3df4a31b711883ea53798abc7eaf', starter: 'starter:drift-queen', voice: 'mischief', topic: 'racing' },
  { id: '9031ac35392f1457e64db744f7f4ebcf', starter: 'starter:ice-cold-pro', voice: 'cool', topic: 'racing' },
  { id: '1c8331a917e8ffa79a7f6de7530fd078', starter: 'starter:rebel', voice: 'mischief', topic: 'mixed' },
  { id: '733ca96f13e2be6edacf23ddac73558d', starter: 'starter:veteran', voice: 'cool', topic: 'mixed' },
  { id: 'de829edfcadea232a40fd3b5ecc6a073', starter: 'starter:rally-specialist', voice: 'bold', topic: 'racing' },
  { id: '92b39a431a06a8e297df79781feb9eaf', starter: 'starter:daredevil', voice: 'mischief', topic: 'racing' },
  { id: '93d65ac4d7cbbbb4d90c64b250bf4567', starter: 'starter:speed-demon', voice: 'bold', topic: 'racing' },
  { id: 'd5f395bfbe7f581d6a2ddbfc748bf237', starter: 'starter:rookie', voice: 'sunny', topic: 'mixed' },
  { id: '03de5ea6ff1b748fffe858b25f8e1d3e', starter: 'starter:underground-racer', voice: 'cool', topic: 'garage' },
  { id: '423070e9a95110c369cd75168cb38ce3', starter: 'starter:strategist', voice: 'cool', topic: 'racing' },
  { id: 'c8cd7738fc40e72a4a5dd37db403a2f9', starter: 'starter:champion', voice: 'bold', topic: 'mixed' },
  { id: '71d7fff583a13a01a937bdd1098f70fc', starter: 'starter:wildcard', voice: 'mischief', topic: 'garage' },
  { id: '74e236ec0f6e0bbbbe155c36746d8d9b', starter: 'starter:fearless-rookie', voice: 'sunny', topic: 'racing' },
]

export function defaultPersonality(id: string): RacerPersonality {
  const profile = starterDrivers.find(driver => driver.id === id)
  if (profile) return { voice: profile.voice, topic: profile.topic }
  const car = CAR_IDS.find(key => BUNDLED_RACERS[key] === id)
  return { voice: car ? voices[car] : 'cool', topic: 'mixed' }
}
