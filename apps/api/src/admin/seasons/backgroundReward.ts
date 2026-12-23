import { decodeAssetRef } from '../../../../../src/domain/contentStudio/cardBackground.js'
import { winterSeason, type SeasonDefinition } from '../../../../../src/domain/progression/seasonDefinition.js'
import { seasonBackgroundDefinition, seasonBackgroundFeature, type SeasonBackgroundDefinition } from '../../../../../src/domain/progression/seasonBackground.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import {
  readSeasonRegistry, SEASON_PARTITION, SEASON_REGISTRY_ID, SEASON_REGISTRY_KIND, type SeasonRegistry,
} from './registry.js'
import { writeRegistry } from './store.js'

const PIN_ATTEMPTS = 3

function activeSeason(registry: SeasonRegistry | undefined, now: number): SeasonDefinition | undefined {
  const published = registry?.records.filter(row => row.state === 'published').map(row => row.definition) ?? []
  return [winterSeason, ...published].find(season => season.startsAt <= now && now < season.endsAt)
}

function pinDefinition(registry: SeasonRegistry | undefined, season: SeasonDefinition): SeasonBackgroundDefinition {
  const assigned = registry?.posters?.find(row => row.id === season.id)?.poster
  const poster = assigned === undefined ? undefined : decodeAssetRef(assigned)
  if (assigned !== undefined && !poster) throw new Error('Invalid season background assignment.')
  return seasonBackgroundFeature(seasonBackgroundDefinition(season, poster)).definition
}

function withPinnedBackground(previous: SeasonRegistry | undefined, background: SeasonBackgroundDefinition): SeasonRegistry {
  const registry: SeasonRegistry = previous ?? {
    id: SEASON_REGISTRY_ID, userId: SEASON_PARTITION, kind: SEASON_REGISTRY_KIND, ttl: -1, records: [], audit: [],
  }
  return { ...registry, backgroundRewards: [...registry.backgroundRewards ?? [], background] }
}

/** First eligible account synchronization freezes the exact live poster edition for every player.
 * The registry ETag arbitrates a concurrent poster edit or another player's initial award.
 * This is called only by the authenticated reward owner, never an artwork or preview read. */
export async function activeSeasonBackgroundReward(config: ApiConfig, now: number): Promise<SeasonBackgroundDefinition | undefined> {
  for (let attempt = 0; attempt < PIN_ATTEMPTS; attempt++) {
    const previous = await readSeasonRegistry(config, 'current')
    const season = activeSeason(previous, now)
    if (!season) return undefined
    const pinned = previous?.backgroundRewards?.find(row => row.seasonId === season.id)
    if (pinned) return pinned
    const background = pinDefinition(previous, season)
    try {
      await writeRegistry(config, previous, withPinnedBackground(previous, background))
      return background
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== HTTP_STATUS.conflict || attempt === PIN_ATTEMPTS - 1) throw error
    }
  }
  throw new Error('Could not pin the season background reward.')
}
