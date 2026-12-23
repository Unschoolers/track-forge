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

function withPinnedBackground(previous: SeasonRegistry | undefined, background: SeasonBackgroundDefinition): SeasonRegistry {
  const registry: SeasonRegistry = previous ?? {
    id: SEASON_REGISTRY_ID, userId: SEASON_PARTITION, kind: SEASON_REGISTRY_KIND, ttl: -1, records: [], audit: [],
  }
  const remaining = (registry.backgroundRewards ?? []).filter(row => row.seasonId !== background.seasonId)
  return { ...registry, backgroundRewards: [...remaining, background] }
}

/** Correct only the built-in Winter welcome pin; explicit track rewards are unchanged. */
function correctWinterPin(previous: SeasonRegistry | undefined): SeasonRegistry | undefined {
  const pinned = previous?.backgroundRewards?.find(row => row.seasonId === winterSeason.id)
  const intended = seasonBackgroundDefinition(winterSeason)
  return pinned && pinned.id !== intended.id ? withPinnedBackground(previous, intended) : previous
}

function pinActiveReward(previous: SeasonRegistry | undefined, now: number) {
  const season = activeSeason(previous, now)
  if (!season) return { registry: previous, background: undefined }
  const pinned = previous?.backgroundRewards?.find(row => row.seasonId === season.id)
  if (pinned) return { registry: previous, background: pinned }
  const background = seasonBackgroundFeature(seasonBackgroundDefinition(season)).definition
  return { registry: withPinnedBackground(previous, background), background }
}

/** First eligible account synchronization pins the actual home scene, not promotional media.
 * A previous incorrect Winter pin is corrected even after the season has ended.
 * The registry ETag arbitrates concurrent edits and first awards. */
export async function activeSeasonBackgroundReward(config: ApiConfig, now: number): Promise<SeasonBackgroundDefinition | undefined> {
  for (let attempt = 0; attempt < PIN_ATTEMPTS; attempt++) {
    const previous = await readSeasonRegistry(config, 'current')
    const { registry, background } = pinActiveReward(correctWinterPin(previous), now)
    if (!registry || registry === previous) return background
    try {
      await writeRegistry(config, previous, registry)
      return background
    } catch (error) {
      if (!(error instanceof HttpError) || error.status !== HTTP_STATUS.conflict || attempt === PIN_ATTEMPTS - 1) throw error
    }
  }
  throw new Error('Could not pin the season background reward.')
}
