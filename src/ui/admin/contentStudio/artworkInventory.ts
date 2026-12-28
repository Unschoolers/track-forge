import { racerIdentity } from './racerIdentity'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import type { StudioRigUsage } from '@/domain/contentStudio/catalogLifecycle'
import type { RacerRecord } from '@/domain/contentStudio/racers'
import { exactRecord, rigInventory } from './racerRigGalleryStatus'
import type { RacerClient } from './racerClient'
import { bundledRigArtwork, type RigArtworkOption } from './racerRigSources'

export const REVISION_PREFIX = 8

export interface ArtworkRow {
  key: string
  racer: string
  title: string
  thumbnail?: string | undefined
  art?: StudioSummary
  source?: RigArtworkOption
  rig?: StudioRigUsage
  local?: boolean
  unavailable?: boolean
}

function identities(records: readonly RacerRecord[]) {
  const labels = new Map<string, Set<string>>()
  for (const { definition } of records) {
    const sources = [definition.avatar, ...Object.values(definition.avatarVariants ?? {}), ...Object.values(definition.cards)]
    for (const source of sources) {
      if (!source || !('id' in source)) continue
      const key = `${source.id}@${source.revision}`
      const names = labels.get(key) ?? new Set<string>()
      names.add(`${definition.label} · ${racerIdentity(definition)}`)
      labels.set(key, names)
    }
  }
  return labels
}

function uploaded(items: StudioSummary[], records: readonly RacerRecord[]): ArtworkRow[] {
  const names = identities(records)
  return items.map(art => ({
    art, key: `upload:${art.id}@${art.revision}`, thumbnail: art.thumbnail?.dataUrl,
    racer: [...names.get(`${art.id}@${art.revision}`) ?? []].join(' / ') || art.label,
    title: art.kind === 'avatar' ? `Avatar · ${art.rarity}` : `${art.rarity} card`,
  }))
}

function bundled(): ArtworkRow[] {
  return bundledRigArtwork().map(source => ({
    source, key: source.key, thumbnail: source.thumbnail, racer: source.group, title: `${source.detail} · Built-in`,
  }))
}

export async function artworkInventory(client: RacerClient) {
  const [avatars, cards, racers] = await Promise.all([client.listArtwork('avatar'), client.listArtwork('racer-card'), client.listRacers()])
  const rows = [...uploaded([...avatars, ...cards], racers), ...bundled()]
  const keys = rows.filter(row => row.art?.kind !== 'avatar').map(row => row.key)
  const { byKey, drafts, unavailable } = await rigInventory(client.rigs, keys)
  await Promise.all(rows.map(async row => {
    if (row.art?.kind === 'avatar') return
    row.local = drafts?.has(row.key) ?? false
    const matches = byKey.get(row.key) ?? []
    const rig = row.source ? await exactRecord(row.source, matches) : uploadedRig(matches)
    row.unavailable = unavailable || rig === 'unknown'
    if (rig && rig !== 'unknown') row.rig = rig
  }))
  return rows.filter(row => row.art || row.rig || row.local)
}

function uploadedRig(matches: readonly StudioRigUsage[]) {
  return matches.length > 1 ? 'unknown' : matches[0]
}
