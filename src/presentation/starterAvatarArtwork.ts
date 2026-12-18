import streetRacer from '../assets/avatars/starters/street-racer.webp'
import precisionDriver from '../assets/avatars/starters/precision-driver.webp'
import rallyMechanic from '../assets/avatars/starters/rally-mechanic.webp'
import driftQueen from '../assets/avatars/starters/drift-queen.webp'
import iceColdPro from '../assets/avatars/starters/ice-cold-pro.webp'
import rebel from '../assets/avatars/starters/rebel.webp'
import veteran from '../assets/avatars/starters/veteran.webp'
import rallySpecialist from '../assets/avatars/starters/rally-specialist.webp'
import daredevil from '../assets/avatars/starters/daredevil.webp'
import speedDemon from '../assets/avatars/starters/speed-demon.webp'
import rookie from '../assets/avatars/starters/rookie.webp'
import undergroundRacer from '../assets/avatars/starters/underground-racer.webp'
import strategist from '../assets/avatars/starters/strategist.webp'
import champion from '../assets/avatars/starters/champion.webp'
import wildcard from '../assets/avatars/starters/wildcard.webp'
import fearlessRookie from '../assets/avatars/starters/fearless-rookie.webp'

const artwork: Readonly<Record<string, string>> = {
  'starter:street-racer': streetRacer,
  'starter:precision-driver': precisionDriver,
  'starter:rally-mechanic': rallyMechanic,
  'starter:drift-queen': driftQueen,
  'starter:ice-cold-pro': iceColdPro,
  'starter:rebel': rebel,
  'starter:veteran': veteran,
  'starter:rally-specialist': rallySpecialist,
  'starter:daredevil': daredevil,
  'starter:speed-demon': speedDemon,
  'starter:rookie': rookie,
  'starter:underground-racer': undergroundRacer,
  'starter:strategist': strategist,
  'starter:champion': champion,
  'starter:wildcard': wildcard,
  'starter:fearless-rookie': fearlessRookie,
}

export function starterAvatarArtwork(id: string): string | undefined {
  return Object.hasOwn(artwork, id) ? artwork[id] : undefined
}
