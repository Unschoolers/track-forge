import { createHash, randomBytes } from 'node:crypto'
import { isArcadeKind, validArcadeBuild, MAX_ARCADE_LEVEL_BYTES, MAX_BOARD_ENTRIES, type ArcadeBoard, type ArcadeCard, type ArcadeCatalog, type ArcadeCourse, type ArcadeDraft, type ArcadeEntry, type ArcadeKind, type ArcadeScore, type ArcadeStudio } from '../../../../src/domain/playground/arcade.js'
import { registeredPlayerName } from '../auth/playerNames.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { HttpError } from '../http/http.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { validateArcadeLevel } from './verifier.js'

export const ARCADE_PARTITION = 'admin-arcade-v1'
const DRAFT_PARTITION = 'admin-arcade-drafts-v1'
const CATALOG_ID = 'arcade-catalog'
const OWNER_PREFIX_LENGTH = 24
const REVISION_BYTES = 32
const FLOAT64_BYTES = 8
const MAX_BEST_ATTEMPTS = 5
type CatalogDocument = { id: string; userId: string; kind: 'admin-arcade-catalog'; ttl: -1; live: ArcadeCard[]; _etag?: string }
type CourseDocument = { id: string; userId: string; kind: 'arcade-course'; course: ArcadeCourse; ttl: -1 }
type DraftDocument = { id: string; userId: string; kind: 'admin-arcade-draft'; draft: ArcadeCourse & { createdAt: number }; ttl: -1 }
type ScoreDocument = ArcadeScore & { id: string; userId: string; leaderboardId: string; kind: 'arcade-best'; name: string; rankKey: string; updatedAt: number; _etag?: string }
const digest = (value: string) => createHash('sha256').update(value).digest('hex')
const container = (config: ApiConfig) => cosmosContainer(config, 'inbox')
const records = (config: ApiConfig) => cosmosContainer(config, 'records')
const boardId = (kind: ArcadeKind, revision: string) => digest(JSON.stringify(['arcade-board-v1', kind, revision]))
const draftId = (owner: string, revision: string) => `${digest(owner).slice(0, OWNER_PREFIX_LENGTH)}-${revision}`

function invalidStored(): never { throw new Error('Invalid stored Arcade content.') }
function revision(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) }
function validScore(value: unknown): value is ArcadeScore {
  if (!value || typeof value !== 'object' || !('count' in value) || !('timeMs' in value) || !('distance' in value) || !validArcadeBuild(value)) return false
  return Number.isSafeInteger(value.count) && Number(value.count) >= 0 && Number.isSafeInteger(value.timeMs) &&
    Number(value.timeMs) > 0 && Number.isFinite(value.distance) && Number(value.distance) >= 0
}
function validCourse(row: CourseDocument, kind: ArcadeKind, rev: string): ArcadeCourse {
  const course = row.course
  if (row.id !== `${kind}-${rev}` || row.userId !== ARCADE_PARTITION || row.kind !== 'arcade-course' ||
      course?.kind !== kind || course.revision !== rev || !course.name || !course.level || typeof course.level !== 'object') return invalidStored()
  return course
}
async function liveDocument(config: ApiConfig): Promise<CatalogDocument> {
  try {
    const { resource } = await withCosmosRetry(() => container(config).item(CATALOG_ID, ARCADE_PARTITION).read<CatalogDocument>())
    if (!resource) return { id: CATALOG_ID, userId: ARCADE_PARTITION, kind: 'admin-arcade-catalog', ttl: -1, live: [] }
    if (resource.id !== CATALOG_ID || resource.userId !== ARCADE_PARTITION || resource.kind !== 'admin-arcade-catalog' ||
        resource.ttl !== -1 || !resource._etag || !Array.isArray(resource.live)) return invalidStored()
    if (resource.live.some(item => !item || !isArcadeKind(item.kind) ||
        typeof item.name !== 'string' || !item.name || !revision(item.revision)) ||
        new Set(resource.live.map(item => item.kind)).size !== resource.live.length) return invalidStored()
    return resource
  } catch (error) { if (isNotFoundError(error)) return { id: CATALOG_ID, userId: ARCADE_PARTITION, kind: 'admin-arcade-catalog', ttl: -1, live: [] }; throw error }
}
export async function readArcadeCatalog(config: ApiConfig): Promise<ArcadeCatalog> {
  return { live: (await liveDocument(config)).live }
}
export async function readArcadeCourse(config: ApiConfig, kind: ArcadeKind, rev: string): Promise<ArcadeCourse> {
  if (!revision(rev)) throw new HttpError(HTTP_STATUS.notFound, 'Arcade course not found.')
  const catalog = await liveDocument(config)
  if (!catalog.live.some(item => item.kind === kind && item.revision === rev)) throw new HttpError(HTTP_STATUS.notFound, 'Arcade course not found.')
  try {
    const { resource } = await withCosmosRetry(() => container(config).item(`${kind}-${rev}`, ARCADE_PARTITION).read<CourseDocument>())
    if (!resource) throw new HttpError(HTTP_STATUS.notFound, 'Arcade course not found.')
    return validCourse(resource, kind, rev)
  } catch (error) { if (isNotFoundError(error)) throw new HttpError(HTTP_STATUS.notFound, 'Arcade course not found.'); throw error }
}
export async function stageArcade(config: ApiConfig, owner: string,
  input: { name: string; kind: ArcadeKind; level: unknown; now: number }): Promise<ArcadeDraft> {
  const { name, kind, level, now } = input
  if (Buffer.byteLength(JSON.stringify(level), 'utf8') > MAX_ARCADE_LEVEL_BYTES) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Arcade course exceeds the storage limit.')
  const revision = digest(JSON.stringify([kind, name, level]))
  const course: ArcadeCourse = { kind, name, revision, level }
  const row: DraftDocument = { id: draftId(owner, revision), userId: DRAFT_PARTITION, kind: 'admin-arcade-draft', draft: { ...course, createdAt: now }, ttl: -1 }
  try { await withCosmosRetry(() => container(config).items.create(row)) }
  catch (error) {
    if (!isConflictError(error)) throw error
    const { resource } = await withCosmosRetry(() => container(config).item(row.id, DRAFT_PARTITION).read<DraftDocument>())
    if (resource?.userId !== DRAFT_PARTITION || resource.kind !== row.kind || resource.draft.revision !== revision) return invalidStored()
    return { kind, name, revision, createdAt: resource.draft.createdAt }
  }
  return { kind, name, revision, createdAt: now }
}
export async function readArcadeDraft(config: ApiConfig, id: unknown): Promise<ArcadeCourse> {
  if (!revision(id)) throw new HttpError(HTTP_STATUS.notFound, 'Arcade draft not found.')
  const { resources } = await withCosmosRetry(() => container(config).items.query<DraftDocument>({
    query: 'SELECT TOP 1 c.id,c.userId,c.kind,c.draft FROM c WHERE c.kind = @kind AND c.draft.revision = @revision',
    parameters: [{ name: '@kind', value: 'admin-arcade-draft' }, { name: '@revision', value: id }],
  }, { partitionKey: DRAFT_PARTITION, maxItemCount: 1 }).fetchAll())
  const row = resources[0]
  if (!row || row.userId !== DRAFT_PARTITION || row.kind !== 'admin-arcade-draft' || row.draft.revision !== id) throw new HttpError(HTTP_STATUS.notFound, 'Arcade draft not found.')
  return { kind: row.draft.kind, name: row.draft.name, revision: row.draft.revision, level: row.draft.level }
}
export async function readArcadeStudio(config: ApiConfig): Promise<ArcadeStudio> {
  const catalog = await liveDocument(config)
  const { resources } = await withCosmosRetry(() => container(config).items.query<{
    userId: string; kind: string; draftKind: unknown; name: unknown; revision: unknown; createdAt: unknown
  }>({
    query: 'SELECT c.userId,c.kind,c.draft.kind AS draftKind,c.draft.name AS name,c.draft.revision AS revision,c.draft.createdAt AS createdAt FROM c WHERE c.kind = @kind ORDER BY c.draft.createdAt DESC',
    parameters: [{ name: '@kind', value: 'admin-arcade-draft' }],
  }, { partitionKey: DRAFT_PARTITION }).fetchAll())
  const drafts = resources.filter(row => row.userId === DRAFT_PARTITION && row.kind === 'admin-arcade-draft').map(row => {
    if (!isArcadeKind(row.draftKind) || typeof row.name !== 'string' || !row.name || !revision(row.revision) ||
        !Number.isSafeInteger(row.createdAt)) return invalidStored()
    return { kind: row.draftKind, name: row.name, revision: row.revision, createdAt: Number(row.createdAt) }
  })
  return { live: catalog.live, drafts }
}

async function courseForPublication(config: ApiConfig, kind: ArcadeKind, input: unknown): Promise<ArcadeCourse> {
  if (typeof input !== 'string') throw new HttpError(HTTP_STATUS.badRequest, 'Choose a saved Arcade draft.')
  const course = await readArcadeDraft(config, input)
  if (course.kind !== kind) throw new HttpError(HTTP_STATUS.badRequest, 'Draft kind does not match publication kind.')
  const checked = await validateArcadeLevel(course.level)
  if (!checked || checked.kind !== kind) throw new HttpError(HTTP_STATUS.conflict, 'Arcade draft no longer validates. Stage it again.')
  return { ...course, level: checked.level }
}

async function writeCourse(config: ApiConfig, course: ArcadeCourse): Promise<ArcadeCard> {
  const published = { ...course, revision: randomBytes(REVISION_BYTES).toString('hex') }
  await withCosmosRetry(() => container(config).items.upsert<CourseDocument>({
    id: `${course.kind}-${published.revision}`, userId: ARCADE_PARTITION, kind: 'arcade-course', course: published, ttl: -1,
  }))
  return { kind: course.kind, name: course.name, revision: published.revision }
}

async function commitCatalog(config: ApiConfig, previous: CatalogDocument, live: ArcadeCard[]): Promise<void> {
  const next: CatalogDocument = { id: CATALOG_ID, userId: ARCADE_PARTITION, kind: 'admin-arcade-catalog', ttl: -1, live }
  try {
    const store = container(config)
    const etag = previous._etag
    if (etag) await withCosmosRetry(() => store.item(CATALOG_ID, ARCADE_PARTITION).replace(next, { accessCondition: { type: 'IfMatch', condition: etag } }))
    else await withCosmosRetry(() => store.items.create(next))
  } catch (error) {
    if (isConflictError(error) || isPreconditionFailedError(error)) throw new HttpError(HTTP_STATUS.conflict, 'Arcade publication changed. Refresh Studio.')
    throw error
  }
}

export async function changeArcadePublication(config: ApiConfig, action: 'publish' | 'unpublish', kind: ArcadeKind,
  expectedRevision: string | null, draftIdInput?: unknown): Promise<ArcadeStudio> {
  const before = await liveDocument(config)
  const current = before.live.find(item => item.kind === kind)
  if ((current?.revision ?? null) !== expectedRevision) throw new HttpError(HTTP_STATUS.conflict, 'Arcade publication changed. Refresh Studio.')
  const course = action === 'publish' ? await courseForPublication(config, kind, draftIdInput) : undefined
  const live = before.live.filter(item => item.kind !== kind)
  if (course) live.push(await writeCourse(config, course))
  await commitCatalog(config, before, live)
  return readArcadeStudio(config)
}

function better(kind: ArcadeKind, left: ArcadeScore, right: ArcadeScore): boolean {
  if (kind === 'time-bomb') return left.timeMs < right.timeMs
  if (kind === 'coin-rush') return left.count > right.count || (left.count === right.count && left.timeMs < right.timeMs)
  return left.distance < right.distance || (left.distance === right.distance && left.timeMs < right.timeMs)
}
function sortable(value: number): string {
  const bytes = Buffer.alloc(FLOAT64_BYTES)
  bytes.writeDoubleBE(value)
  return bytes.toString('hex')
}
function rankingKey(kind: ArcadeKind, score: ArcadeScore): string {
  if (kind === 'coin-rush') return sortable(Number.MAX_SAFE_INTEGER - score.count) + sortable(score.timeMs)
  if (kind === 'precision-jump') return sortable(score.distance) + sortable(score.timeMs)
  return sortable(score.timeMs)
}
function publicScore({ count, timeMs, distance, car, playerTuning }: ArcadeScore): ArcadeScore {
  return { count, timeMs, distance, car, ...(playerTuning ? { playerTuning } : {}) }
}
function entry(row: ScoreDocument, owner: string, leaderboardId: string, kind: ArcadeKind): ArcadeEntry {
  if (row.kind !== 'arcade-best' || row.leaderboardId !== leaderboardId || row.id !== digest(row.userId) ||
      !revision(row.leaderboardId) || !validScore(row) || typeof row.name !== 'string' || row.rankKey !== rankingKey(kind, row)) return invalidStored()
  return { ...publicScore(row), name: row.name, mine: row.userId === owner }
}
export async function readArcadeBoard(config: ApiConfig, course: ArcadeCourse, owner: string): Promise<ArcadeBoard> {
  const leaderboardId = boardId(course.kind, course.revision)
  const { resources } = await withCosmosRetry(() => records(config).items.query<ScoreDocument>({
    query: 'SELECT TOP 10 c.id,c.userId,c.leaderboardId,c.kind,c.name,c.rankKey,c.count,c.timeMs,c.distance,c.car,c.playerTuning,c.updatedAt FROM c WHERE c.kind = @kind ORDER BY c.rankKey ASC',
    parameters: [{ name: '@kind', value: 'arcade-best' }],
  }, { partitionKey: leaderboardId, maxItemCount: MAX_BOARD_ENTRIES }).fetchAll())
  const rows = resources.map(row => entry(row, owner, leaderboardId, course.kind))
  const best = await readBest(config, leaderboardId, owner)
  if (best) entry(best, owner, leaderboardId, course.kind)
  return { revision: course.revision, entries: rows, ...(best ? { best: publicScore(best) } : {}) }
}
async function readBest(config: ApiConfig, leaderboardId: string, owner: string): Promise<ScoreDocument | null> {
  try {
    const { resource } = await withCosmosRetry(() => records(config).item(digest(owner), leaderboardId).read<ScoreDocument>())
    if (!resource) return null
    if (resource.id !== digest(owner) || resource.userId !== owner || resource.leaderboardId !== leaderboardId) return invalidStored()
    if (!validScore(resource) || !/^[a-f0-9]{16,32}$/.test(resource.rankKey)) return invalidStored()
    return resource
  } catch (error) { if (isNotFoundError(error)) return null; throw error }
}
export async function recordArcadeBest(config: ApiConfig, course: ArcadeCourse, owner: string, score: ArcadeScore): Promise<void> {
  if (!validScore(score)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid verified Arcade score.')
  const leaderboardId = boardId(course.kind, course.revision)
  const name = await registeredPlayerName(config, owner) ?? 'Driver'
  const row: ScoreDocument = { ...publicScore(score), id: digest(owner), userId: owner, leaderboardId, kind: 'arcade-best', name,
    rankKey: rankingKey(course.kind, score), updatedAt: Date.now() }
  const collection = records(config)
  for (let attempt = 0; attempt < MAX_BEST_ATTEMPTS; attempt++) {
    const previous = await readBest(config, leaderboardId, owner)
    if (previous && !better(course.kind, score, previous)) return
    try {
      const etag = previous?._etag
      if (etag) await withCosmosRetry(() => collection.item(row.id, leaderboardId).replace(row, { accessCondition: { type: 'IfMatch', condition: etag } }))
      else await withCosmosRetry(() => collection.items.create(row))
      return
    } catch (error) { if (isConflictError(error) || isPreconditionFailedError(error)) continue; throw error }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Arcade best changed. Retry the submission.')
}
