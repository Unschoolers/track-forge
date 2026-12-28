import { STUDIO_RARITIES } from '../../../../src/domain/contentStudio/catalog.js'
import type { StudioRacerUsage } from '../../../../src/domain/contentStudio/catalogLifecycle.js'
import { decodeAssetRef, type AssetRef } from '../../../../src/domain/contentStudio/cardBackground.js'
import { decodeRacerRecord } from '../../../../src/domain/contentStudio/racers.js'
import { isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { cupArtworkKind, hasReleasedRacer, racerCatalogPartition } from './racerStore.js'

const avatarVariants = STUDIO_RARITIES.filter(rarity => rarity !== 'Common').map(rarity => `c.record.definition.avatarVariants["${rarity}"]`)
const cards = STUDIO_RARITIES.map(rarity => `c.record.definition.cards["${rarity}"]`)
const artworkFields = ['c.record.definition.avatar', ...avatarVariants, ...cards]
const exactArtwork = artworkFields.map(field => `(${field}.id = @id AND ${field}.revision = @revision)`).join(' OR ')
const refKey = (ref: AssetRef) => `${ref.id}@${ref.revision}`

async function racerReferences(ref: AssetRef) {
  const query = {
    query: `SELECT c.record, c.kind FROM c WHERE c.kind IN ('racer', @cupArtworkKind) AND (${exactArtwork})`,
    parameters: [{ name: '@id', value: ref.id }, { name: '@revision', value: ref.revision }, { name: '@cupArtworkKind', value: cupArtworkKind }],
  }
  const container = cosmosContainer(getConfig(), 'inbox')
  const { resources } = await withCosmosRetry(() => container.items.query<{ record: unknown; kind: string }>(
    query, { partitionKey: racerCatalogPartition },
  ).fetchAll())
  return resources.map(row => ({ record: decodeRacerRecord(row.record), kind: row.kind }))
}

async function cupWeeksForRacers(revisions: string[]) {
  const weeks = new Map<string, number[]>()
  if (!revisions.length) return weeks
  const query = {
    query: `SELECT c.snapshot.week AS week, c.racerReward.id AS id, c.racerReward.revision AS revision
      FROM c WHERE c.kind = 'weekly-cup-manifest' AND ARRAY_CONTAINS(@revisions, c.racerReward.revision)`,
    parameters: [{ name: '@revisions', value: revisions }],
  }
  const container = cosmosContainer(getConfig(), 'cups')
  const { resources } = await withCosmosRetry(() => container.items.query<{ week: unknown; id: unknown; revision: unknown }>(query).fetchAll())
  for (const { week, ...identity } of resources) {
    const ref = decodeAssetRef(identity)
    if (!ref || !isWeeklyCupId(week)) throw new Error('Invalid Cup artwork usage.')
    const key = refKey(ref)
    const existing = weeks.get(key) ?? []
    existing.push(week)
    weeks.set(key, existing)
  }
  return weeks
}

/** Historical catalog publications and award releases continue to pin their exact artwork.
 * Staged Cup-only variants matter once selected by a Cup or released to a player. */
export async function readRacerArtworkUsage(ref: AssetRef): Promise<StudioRacerUsage[]> {
  const references = await racerReferences(ref)
  const revisions = references.filter(({ record }) => record.state === 'published').map(({ record }) => record.revision)
  const weeks = await cupWeeksForRacers(revisions)
  const usage: StudioRacerUsage[] = []
  for (const { record, kind } of references) {
    const { revision, definition: { id, label }, state } = record
    const identity = { id, revision }
    const cupWeeks = (weeks.get(refKey(identity)) ?? []).sort((a, b) => a - b)
    if (kind === cupArtworkKind && !cupWeeks.length && !await hasReleasedRacer(identity)) continue
    usage.push({ ...identity, label, state, cupWeeks })
  }
  return usage
}
