import type { SeasonCommand, SeasonDefinition, SeasonRecord } from '../../../../../src/domain/progression/seasonDefinition.js'
import { backgroundRewardId } from '../../../../../src/domain/progression/backgroundCollectible.js'
import type { AssetRef } from '../../../../../src/domain/contentStudio/cardBackground.js'
import { requirePublishedBackground } from '../cardBackgrounds.js'
import { withCupScheduleLock, type CupScheduleGuard } from '../../cups/cupScheduleLock.js'
import { HttpError } from '../../http/http.js'
import { HTTP_STATUS } from '../../http/httpStatus.js'
import { cosmosContainer } from '../../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../../infrastructure/config.js'
import { isConflictError, isPreconditionFailedError, withCosmosRetry } from '../../infrastructure/cosmosErrors.js'
import { hash, stable } from '../contentHash.js'
import { applySeasonCommand, decodeSeasonCommand, invalidCommand, seasonConflict } from './commands.js'
import { requireSeasonCalendar } from './calendar.js'
import {
  MAX_SEASONS, MAX_SEASON_AUDIT, SEASON_PARTITION, SEASON_REGISTRY_ID, SEASON_REGISTRY_KIND,
  readSeasonRegistry, type SeasonAudit, type SeasonRegistry,
} from './registry.js'

function replay(command: SeasonCommand, registry: SeasonRegistry | undefined, requestHash: string): SeasonRecord | undefined {
  const entry = registry?.audit.find(item => item.operationId === command.operationId)
  if (!entry) return undefined
  const record = registry?.records.find(item => item.definition.id === entry.id)
  if (entry.requestHash !== requestHash || !record || record.definition.revision !== entry.revision) return seasonConflict()
  return record
}

interface SeasonPublicationLease {
  readonly guard: CupScheduleGuard
  readonly markUncertain: () => void
}

export async function writeRegistry(config: ApiConfig, previous: SeasonRegistry | undefined, next: SeasonRegistry,
  lease?: SeasonPublicationLease): Promise<void> {
  const storage = cosmosContainer(config, 'inbox')
  try {
    if (previous?._etag) {
      const condition = { accessCondition: { type: 'IfMatch' as const, condition: previous._etag } }
      await withCosmosRetry(() => storage.item(SEASON_REGISTRY_ID, SEASON_PARTITION).replace(next, condition))
    } else {
      await withCosmosRetry(() => storage.items.create(next))
    }
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) return seasonConflict()
    // Preserve the shared lock for an uncertain reservation so a Cup cannot move.
    lease?.markUncertain()
    throw error
  }
}

/** Published track collectibles must reference immutable, published artwork. */
async function requireSeasonBackgrounds(season: SeasonDefinition): Promise<void> {
  const assets = new Map<string, AssetRef>()
  for (const reward of [season.welcome, ...season.free, ...season.founder]) {
    if (reward?.kind === 'background' && typeof reward.artwork !== 'string')
      assets.set(backgroundRewardId(reward.artwork), reward.artwork)
  }
  await Promise.all([...assets.values()].map(asset => requirePublishedBackground(asset)))
}

async function commitSeason(config: ApiConfig, command: SeasonCommand, actor: string,
  lease?: SeasonPublicationLease): Promise<SeasonRecord> {
  const requestHash = hash(stable(command))
  const previous = await readSeasonRegistry(config, lease ? 'current' : undefined)
  const repeated = replay(command, previous, requestHash)
  if (repeated) return repeated
  const records = previous?.records ?? []
  const current = records.find(record => record.definition.id === command.definition.id)
  if (!current && records.length >= MAX_SEASONS) throw new HttpError(HTTP_STATUS.conflict, 'Season registry is full.')
  const published = records.filter(record => record.state === 'published')
  let next = applySeasonCommand(command, current, published, Date.now())
  if (command.action === 'publish') {
    if (!lease) return invalidCommand()
    await requireSeasonBackgrounds(command.definition)
    await requireSeasonCalendar(config, command.definition, lease.guard)
    next = applySeasonCommand(command, current, published, Date.now())
  }
  const audit: SeasonAudit = { id: next.definition.id, revision: next.definition.revision, action: command.action,
    operationId: command.operationId, requestHash, actor: hash(actor), at: Date.now() }
  const updated = current ? records.map(record => record === current ? next : record) : [...records, next]
  await writeRegistry(config, previous, { id: SEASON_REGISTRY_ID, userId: SEASON_PARTITION, kind: SEASON_REGISTRY_KIND, ttl: -1,
    music: previous?.music ?? [], posters: previous?.posters ?? [],
    ...(previous?.backgroundRewards ? { backgroundRewards: previous.backgroundRewards } : {}),
    records: updated, audit: [...previous?.audit ?? [], audit].slice(-MAX_SEASON_AUDIT) }, lease)
  return next
}

/** Publication reserves the verified schedule under the same lock as Cup edits.
 * All season lifecycle changes also share one ETag, including overlaps and audit. */
export async function changeSeason(config: ApiConfig, input: Record<string, unknown>, actor: string): Promise<SeasonRecord> {
  const command = decodeSeasonCommand(input)
  const week = command.definition.weeks[0]
  if (command.action !== 'publish' || week === undefined) return commitSeason(config, command, actor)
  return withCupScheduleLock(config, { action: 'season-publish', week }, (markUncertain, guard) =>
    commitSeason(config, command, actor, { guard, markUncertain }))
}
