import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'

/** Older clients validate every reward in a season before accepting inventory. */
export function legacyCompatibleSeason(season: SeasonDefinition): boolean {
  return season.welcome?.kind !== 'background' &&
    !season.free.some(reward => reward?.kind === 'background') &&
    !season.founder.some(reward => reward?.kind === 'background')
}
