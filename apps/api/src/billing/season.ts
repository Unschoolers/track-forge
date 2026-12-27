import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isRehearsalOwner } from '../progression/rehearsalOwner.js'
import { paidSeason, playerSeason } from './catalog.js'

export async function eligibleSeason(config: ApiConfig, userId: string, season: SeasonDefinition | undefined) {
  if (!season || !paidSeason(season.id)) return season
  return playerSeason(season, await isRehearsalOwner(config, { userId, kind: 'registered' }))
}
