import { createHash } from 'node:crypto'
import { CAR_IDS, type CarId } from '../../../../src/domain/carId.js'

export type ActivitySummary =
  | { readonly kind: 'build' }
  | { readonly kind: 'win-only' }
  | { readonly kind: 'finish'; readonly car?: CarId }

export function canonicalRace(activities: readonly string[], car?: CarId) {
  return ['race', [...new Set(activities)].sort(), ...(car === undefined ? [] : [car])]
}

export function activityFingerprint(occurredAt: number, canonical: unknown) {
  return createHash('sha256').update(JSON.stringify([occurredAt, canonical])).digest('hex')
}

// Freeze the historical quest vocabulary. Builds require a track ID and remain unclassified.
const finishes = [['finish']]
for (const flag of ['win', 'multiplayer', 'ghost']) {
  finishes.push(...finishes.map(set => [...set, flag]))
}
const races = [...finishes, ['win']].flatMap(flags => [...CAR_IDS, undefined].map(car => ({
  canonical: canonicalRace(flags, car),
  summary: flags.includes('finish')
    ? { kind: 'finish' as const, ...(car ? { car } : {}) }
    : { kind: 'win-only' as const },
})))

export function matchLegacyRace(occurredAt: number, fingerprint: unknown): ActivitySummary | undefined {
  if (typeof fingerprint !== 'string') return undefined
  return races.find(race => activityFingerprint(occurredAt, race.canonical) === fingerprint)?.summary
}
