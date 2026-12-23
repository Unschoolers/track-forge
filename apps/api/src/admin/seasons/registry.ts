import type { AssetRef } from '../../../../../src/domain/contentStudio/cardBackground.js'
import { decodeSeasonBackgroundDefinitions, type SeasonBackgroundDefinition } from '../../../../../src/domain/progression/seasonBackground.js'
import type { HomeTrack } from '../../../../../src/domain/progression/seasonMedia.js'
import {
  decodeSeasonRecord, validateSeason, winterSeason, type SeasonCommand, type SeasonDefinition, type SeasonRecord,
} from '../../../../../src/domain/progression/seasonDefinition.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { isNotFoundError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { readCurrentPartitionItem } from '../../infrastructure/partitionSessionFence.js'

export const SEASON_PARTITION = 'admin-season-registry-v1'
export const SEASON_REGISTRY_ID = 'registry'
export const SEASON_REGISTRY_KIND = 'admin-season-registry'
export const MAX_SEASONS = 64
export const MAX_SEASON_AUDIT = 256

export interface SeasonAudit {
  readonly id: string
  readonly action: SeasonCommand['action']
  readonly revision: number
  readonly operationId: string
  readonly requestHash: string
  readonly actor: string
  readonly at: number
}
export interface SeasonRegistry {
  readonly id: string
  readonly userId: string
  readonly kind: string
  readonly ttl: number
  readonly records: readonly SeasonRecord[]
  readonly music?: readonly { id: string; track: NonNullable<HomeTrack> }[]
  readonly posters?: readonly { id: string; poster: AssetRef }[]
  readonly backgroundRewards?: readonly SeasonBackgroundDefinition[]
  readonly audit: readonly SeasonAudit[]
  readonly _etag?: string
}

function invalid(): never { throw new Error('Invalid season registry.') }

function decodeAudit(value: SeasonAudit): SeasonAudit {
  if (!value || typeof value.id !== 'string' || !['save', 'publish', 'cancel'].includes(value.action) ||
    !Number.isSafeInteger(value.revision) || value.revision < 1 || typeof value.operationId !== 'string' ||
    !/^[a-f0-9]{64}$/.test(value.requestHash) || !/^[a-f0-9]{64}$/.test(value.actor) ||
    !Number.isSafeInteger(value.at) || value.at < 0) return invalid()
  return value
}

function decodeBackgroundRewards(raw: unknown, published: readonly SeasonDefinition[]): SeasonBackgroundDefinition[] {
  const backgrounds = decodeSeasonBackgroundDefinitions(raw)
  if (!backgrounds || backgrounds.some(item => item.seasonId !== winterSeason.id && !published.some(season => season.id === item.seasonId))) return invalid()
  return backgrounds
}

function decodeRegistry(row: SeasonRegistry): SeasonRegistry {
  if (row.id !== SEASON_REGISTRY_ID || row.userId !== SEASON_PARTITION || row.kind !== SEASON_REGISTRY_KIND || row.ttl !== -1 ||
    !row._etag || !Array.isArray(row.records) || row.records.length > MAX_SEASONS ||
    !Array.isArray(row.audit) || row.audit.length > MAX_SEASON_AUDIT) return invalid()
  const records = row.records.map(value => decodeSeasonRecord(value) ?? invalid())
  if (records.some(record => record.definition.id === winterSeason.id) ||
    new Set(records.map(record => record.definition.id)).size !== records.length) return invalid()
  const published = records.filter(record => record.state === 'published').map(record => record.definition)
  if (published.some(season => validateSeason(season, published).length > 0)) return invalid()
  const backgroundRewards = row.backgroundRewards === undefined ? {} : { backgroundRewards: decodeBackgroundRewards(row.backgroundRewards, published) }
  return { ...row, records, audit: row.audit.map(decodeAudit), ...backgroundRewards }
}

export async function readSeasonRegistry(config: ApiConfig, consistency?: 'current'): Promise<SeasonRegistry | undefined> {
  const container = cosmosContainer(config, 'inbox')
  try {
    const response = await (consistency === 'current'
      ? readCurrentPartitionItem<SeasonRegistry>(container, 'userId', SEASON_PARTITION, SEASON_REGISTRY_ID)
      : withCosmosRetry(() => container.item(SEASON_REGISTRY_ID, SEASON_PARTITION).read<SeasonRegistry>()))
    if (!response.resource) {
      if (response.statusCode === HTTP_STATUS.notFound) return undefined
      return invalid()
    }
    return decodeRegistry(response.resource)
  } catch (error) {
    if (isNotFoundError(error)) return undefined
    throw error
  }
}

export async function listSeasons(config: ApiConfig): Promise<readonly SeasonRecord[]> {
  return (await readSeasonRegistry(config))?.records ?? []
}

/** Only immutable published definitions are returned to trusted server readers. */
export async function publishedSeasons(config: ApiConfig, consistency?: 'current'): Promise<readonly SeasonDefinition[]> {
  const records = (await readSeasonRegistry(config, consistency))?.records ?? []
  return records.filter(record => record.state === 'published').map(record => record.definition)
    .map(season => season.advanced ? season : { ...season, founder: season.founder.map(() => null) })
    .sort((left, right) => left.startsAt - right.startsAt)
}

// A short-lived, write-region observation serves account snapshots and verified
// activities. Publication freezes five minutes before launch. Re-evaluate timestamps
// on every call so a cached schedule never delays activation or extends a release.
const OBSERVATION_MS = 60_000
let observed: { endpoint: string; database: string; at: number; seasons: readonly SeasonDefinition[] } | undefined

async function observedSeasons(config: ApiConfig, time: number) {
  const clock = Date.now()
  if (time <= clock && observed && observed.endpoint === config.cosmosEndpoint && observed.database === config.databaseId &&
    clock >= observed.at && clock - observed.at < OBSERVATION_MS) return observed.seasons
  const seasons = await publishedSeasons(config, 'current')
  if (time <= clock) observed = { endpoint: config.cosmosEndpoint, database: config.databaseId, at: clock, seasons }
  return seasons
}

export async function seasonAt(config: ApiConfig, now: number): Promise<SeasonDefinition | undefined> {
  if (!Number.isSafeInteger(now) || now < winterSeason.endsAt) return undefined
  const seasons = await observedSeasons(config, now)
  const active = seasons.filter(season => season.startsAt <= now && now < season.endsAt)
  if (active.length > 1) return invalid()
  return active[0]
}
