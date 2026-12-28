import { hash, stable } from './contentHash.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { HttpError } from '../http/http.js'
import { readStudio } from './contentStudioStore.js'
import { requirePublishedBackground } from './cardBackgrounds.js'
import { avatarAsset, cardAsset, decodeRacerDefinition, decodeRacerRecord, decodeRacerRef, publishedRacerScenes, racerRef, type AssetRef, type RacerDefinition, type RacerRecord, type RacerRef } from '../../../../src/domain/contentStudio/racers.js'
import type { StudioRarity } from '../../../../src/domain/contentStudio/catalog.js'
import { resolveRacerScene } from '../../../../src/domain/contentStudio/cardScenes.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'

export const racerCatalogPartition = 'admin-racers-v1'
const partition = racerCatalogPartition
const container = () => cosmosContainer(getConfig(), 'inbox')
const address = (id: string, revision: string) => `${hash(id)}-${revision}`
type Row = { id: string; userId: string; kind: string; record: RacerRecord; ttl: number; _etag?: string; cupWeek?: number }
export const cupArtworkKind = 'racer-cup-artwork'
const cupArtworkRevision = (week: number, definition: RacerDefinition) => hash(stable([cupArtworkKind, week, definition]))
function check(id: unknown, revision: unknown): asserts id is string {
  if (typeof id !== 'string' || !id || id.length > 80 || typeof revision !== 'string' || !/^[a-f0-9]{64}$/.test(revision)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer revision.')
}
async function row(id: string, revision: string): Promise<Row | undefined> {
  try { return (await withCosmosRetry(() => container().item(address(id, revision), partition).read<Row>())).resource }
  catch (e) { if (isNotFoundError(e)) return undefined; throw e }
}
function storedRevision(row: Row, record: RacerRecord): string | undefined {
  if (row.kind === 'racer' && row.cupWeek === undefined) return hash(stable(record.definition))
  if (row.kind === cupArtworkKind && isWeeklyCupId(row.cupWeek) && record.state === 'published')
    return cupArtworkRevision(row.cupWeek, record.definition)
}
function verify(r: Row, id: string, revision: string): RacerRecord {
  const record = decodeRacerRecord(r.record)
  if (r.userId !== partition || r.id !== address(id, revision) || record.definition.id !== id || record.revision !== revision || storedRevision(r, record) !== revision || !r._etag) throw new Error('Invalid racer record.')
  return record
}
export async function readRacer(id: unknown, revision: unknown): Promise<RacerRecord> {
  check(id, revision)
  const r = await row(id, revision as string)
  if (!r) throw new HttpError(HTTP_STATUS.notFound, 'Racer revision not found.')
  return verify(r, id, revision as string)
}
async function validateAssets(definition: RacerDefinition) {
  for (const scene of Object.values(definition.scenes ?? {})) {
    if (scene?.background) await requirePublishedBackground(scene.background)
  }
  const avatars = [definition.avatar, ...Object.values(definition.avatarVariants ?? {})]
  const refs = [
    ...avatars.filter(ref => ref && 'id' in ref).map(ref => ({ ref, kind: 'avatar' })),
    ...Object.values(definition.cards).filter(ref => ref && 'id' in ref).map(ref => ({ ref, kind: 'racer-card' })),
  ]
  for (const { ref, kind } of refs) {
    if (!ref || !('id' in ref)) continue
    const asset = await readStudio(ref.id, ref.revision)
    if (asset.lifecycle === 'trashed') throw new HttpError(HTTP_STATUS.conflict, 'Restore this artwork before using it.')
    if (asset.content.kind !== kind || asset.content.artwork.type !== 'upload') throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer artwork reference.')
  }
}
export async function saveRacer(input: unknown): Promise<RacerRecord> {
  let definition: RacerDefinition
  try { definition = decodeRacerDefinition(input) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer definition.') }
  await validateAssets(definition)
  const revision = hash(stable(definition))
  const existing = await row(definition.id, revision)
  if (existing) return verify(existing, definition.id, revision)
  const record: RacerRecord = { definition, revision, state: 'draft', updatedAt: Date.now() }
  try { await withCosmosRetry(() => container().items.create({ id: address(definition.id, revision), userId: partition, kind: 'racer', record, ttl: -1 })) }
  catch (e) { if (!isConflictError(e)) throw e; return readRacer(definition.id, revision) }
  return record
}
export async function publishRacer(id: unknown, revision: unknown): Promise<RacerRecord> {
  check(id, revision)
  const r = await row(id, revision as string)
  if (!r) throw new HttpError(HTTP_STATUS.notFound, 'Racer revision not found.')
  const current = verify(r, id, revision as string)
  if (current.state === 'published') return current
  if (!current.definition.cards.Common) throw new HttpError(HTTP_STATUS.badRequest, 'Common card is required.')
  await validateAssets(current.definition)
  const record: RacerRecord = { ...current, state: 'published', updatedAt: Date.now() }
  const etag = r._etag
  if (!etag) throw new Error('Invalid racer record.')
  try { await withCosmosRetry(() => container().item(r.id, partition).replace({ ...r, record }, { accessCondition: { type: 'IfMatch', condition: etag } })) }
  catch (e) { if (!isConflictError(e) && !isPreconditionFailedError(e)) throw e; const latest = await readRacer(id, revision); if (latest.state === 'published') return latest; throw new HttpError(HTTP_STATUS.conflict, 'Racer changed. Retry.') }
  return record
}
export async function deleteRacer(id: unknown, revision: unknown): Promise<void> {
  check(id, revision)
  const current = await row(id, revision as string)
  if (!current) throw new HttpError(HTTP_STATUS.notFound, 'Racer revision not found.')
  const record = verify(current, id, revision as string)
  if (record.state !== 'draft') throw new HttpError(HTTP_STATUS.conflict, 'Published racers cannot be deleted.')
  const etag = current._etag
  if (!etag) throw new Error('Invalid racer record.')
  try {
    await withCosmosRetry(() => container().item(current.id, partition).delete({ accessCondition: { type: 'IfMatch', condition: etag } }))
  } catch (error) {
    if (isNotFoundError(error)) return
    if (isPreconditionFailedError(error) || isConflictError(error)) throw new HttpError(HTTP_STATUS.conflict, 'Racer changed. Reload and try again.')
    throw error
  }
}
export async function listRacers(cursor?: string) {
  const page = await withCosmosRetry(() => container().items.query({ query: 'SELECT * FROM c WHERE c.kind = @kind ORDER BY c.record.updatedAt DESC', parameters: [{ name: '@kind', value: 'racer' }] }, { partitionKey: partition, maxItemCount: 50, continuationTokenLimitInKB: 8, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext())
  if (page.continuationToken && page.continuationToken === cursor) throw new Error('Racer continuation did not advance.')
  return { items: (page.resources as Row[]).map(r => verify(r, r.record.definition.id, r.record.revision)), ...(page.continuationToken ? { nextCursor: page.continuationToken } : {}) }
}
export async function requirePublishedRacer(input: RacerRef): Promise<RacerRecord> {
  let ref: RacerRef
  try { ref = decodeRacerRef(input) } catch { throw new HttpError(HTTP_STATUS.badRequest, 'Invalid racer reference.') }
  const record = await readRacer(ref.id, ref.revision)
  if (record.state !== 'published' || stable(racerRef(record)) !== stable(ref)) throw new HttpError(HTTP_STATUS.badRequest, 'Racer reference is not published.')
  return record
}

async function requireRacerLegendaryAsset(base: RacerDefinition, artwork: AssetRef, sourceRacerRevision?: string) {
  const previous = base.cards.Legendary
  if (artwork.id === `racer-card:${base.id}-legendary` || (previous && 'id' in previous && artwork.id === previous.id)) return
  const source = sourceRacerRevision ? await readRacer(base.id, sourceRacerRevision) : undefined
  if (stable(source?.definition.cards.Legendary) !== stable(artwork))
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose artwork saved for this racer’s Legendary card.')
}

function replaceLegendaryCard(definition: RacerDefinition, artwork: AssetRef): RacerDefinition {
  const inheritedFraming = resolveRacerScene(definition.scenes, 'Legendary', !definition.cards.Legendary).framing
  const scenes = inheritedFraming && !definition.scenes?.Legendary?.framing
    ? { ...definition.scenes, Legendary: { ...definition.scenes?.Legendary, framing: inheritedFraming } }
    : definition.scenes
  return { ...definition, cards: { ...definition.cards, Legendary: artwork }, ...(scenes ? { scenes } : {}) }
}

/** Pin a Cup-only variant without changing the racer's catalog publications. */
export async function saveCupLegendaryArtwork(week: number, base: RacerRef, artwork: AssetRef, sourceRacerRevision?: string): Promise<RacerRef> {
  const { definition } = await requirePublishedRacer(base)
  await requireRacerLegendaryAsset(definition, artwork, sourceRacerRevision)
  const asset = await readStudio(artwork.id, artwork.revision)
  if (asset.lifecycle === 'archived' || asset.lifecycle === 'trashed')
    throw new HttpError(HTTP_STATUS.conflict, 'Restore this artwork before using it.')
  if (asset.content.kind !== 'racer-card' || asset.content.rarity !== 'Legendary' || asset.content.artwork.type !== 'upload')
    throw new HttpError(HTTP_STATUS.badRequest, 'Choose a saved Legendary card upload.')
  if (stable(definition.cards.Legendary) === stable(artwork)) return base
  const next = replaceLegendaryCard(definition, artwork)
  const revision = cupArtworkRevision(week, next)
  const record: RacerRecord = { definition: next, revision, state: 'published', updatedAt: Date.now() }
  try {
    await withCosmosRetry(() => container().items.create({ id: address(base.id, revision), userId: partition,
      kind: cupArtworkKind, cupWeek: week, record, ttl: -1 }))
  } catch (error) {
    if (!isConflictError(error)) throw error
    return racerRef(await readRacer(base.id, revision))
  }
  return racerRef(record)
}

export async function releaseRacer(ref: RacerRef): Promise<void> {
  await requirePublishedRacer(ref)
  try { await withCosmosRetry(() => container().items.create({ id: `release-${address(ref.id, ref.revision)}`, userId: partition, kind: 'racer-release', racerId: ref.id, revision: ref.revision, ttl: -1 })) }
  catch (e) { if (!isConflictError(e)) throw e }
}
type ReleaseMarker = { kind: string; racerId: string; revision: string }
export async function hasReleasedRacer({ id, revision }: Pick<RacerRef, 'id' | 'revision'>): Promise<boolean> {
  check(id, revision)
  let marker: ReleaseMarker | undefined
  try { marker = (await withCosmosRetry(() => container().item(`release-${address(id, revision)}`, partition).read<ReleaseMarker>())).resource }
  catch (e) { if (!isNotFoundError(e)) throw e }
  if (!marker) return false
  if (marker.kind !== 'racer-release' || marker.racerId !== id || marker.revision !== revision) throw new Error('Invalid racer release marker.')
  return true
}
async function releasedRacer(id: string, revision: string): Promise<RacerRecord> {
  if (!await hasReleasedRacer({ id, revision })) throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
  const record = await readRacer(id, revision)
  if (record.state !== 'published') throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
  return record
}
export async function releasedScenes(id: string, revision: string) {
  return publishedRacerScenes((await releasedRacer(id, revision)).definition)
}
export async function releasedArtwork(id: string, revision: string, slot: string) {
  return racerArtworkFromRecord(await releasedRacer(id, revision), slot)
}

/** Only call after authorizing the published racer for a specific Cup preview. */
export async function publishedCupRacerArtwork(ref: RacerRef, slot: string) {
  return racerArtworkFromRecord(await requirePublishedRacer(ref), slot)
}

async function racerArtworkFromRecord(record: RacerRecord, slot: string) {
  const rarities: Record<string, StudioRarity> = { common: 'Common', rare: 'Rare', 'super-rare': 'Super Rare', legendary: 'Legendary' }
  const avatarSlot = slot === 'avatar' || slot.startsWith('avatar-')
  const tierSlot = slot.startsWith('avatar-') ? slot.slice(7) : slot
  const tier = Object.hasOwn(rarities, tierSlot) ? rarities[tierSlot] : undefined
  const ref = slot === 'avatar' ? record.definition.avatar : tier ? (avatarSlot ? avatarAsset(record.definition, tier) : cardAsset(record.definition, tier)) : undefined
  if (!ref || !('id' in ref)) throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
  return uploadedArtwork(ref, avatarSlot ? 'avatar' : 'racer-card')
}

/** Resolve only an explicitly released Legendary upload, not the Common fallback. */
export async function releasedLegendaryArtwork(id: string, revision: string) {
  const record = await releasedRacer(id, revision)
  const ref = record.definition.cards.Legendary
  if (!ref || !('id' in ref)) throw new HttpError(HTTP_STATUS.notFound, 'Artwork not found.')
  return { ref, dataUrl: await uploadedArtwork(ref, 'racer-card') }
}

async function uploadedArtwork(ref: AssetRef, kind: 'avatar' | 'racer-card'): Promise<string> {
  const asset = await readStudio(ref.id, ref.revision)
  if (asset.content.kind !== kind || asset.content.artwork.type !== 'upload') throw new Error('Invalid released artwork.')
  return asset.content.artwork.dataUrl
}
