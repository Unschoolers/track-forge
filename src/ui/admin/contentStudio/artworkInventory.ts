import type { StudioSummary } from '@/domain/contentStudio/catalog'
import type { StudioRigUsage } from '@/domain/contentStudio/catalogLifecycle'
import type { RacerRecord } from '@/domain/contentStudio/racers'
import { listLayeredRigDraftKeys } from '@/infrastructure/storage/layeredRigDraftStore'
import type { RacerClient } from './racerClient'
import { bundledRigArtwork } from './racerRigSources'

export const REVISION_PREFIX = 8

export interface ArtworkRow {
  key: string
  racer: string
  title: string
  thumbnail?: string | undefined
  art?: StudioSummary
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
      const names = labels.get(source.id) ?? new Set<string>()
      names.add(definition.label)
      labels.set(source.id, names)
    }
  }
  return labels
}

function uploaded(items: StudioSummary[], records: readonly RacerRecord[]): ArtworkRow[] {
  const names = identities(records)
  return items.map(art => ({
    art, key: `upload:${art.id}@${art.revision}`, thumbnail: art.thumbnail?.dataUrl,
    racer: [...names.get(art.id) ?? []].join(' / ') || art.label,
    title: art.kind === 'avatar' ? `Avatar · ${art.rarity}` : `${art.rarity} card`,
  }))
}

function bundled(): ArtworkRow[] {
  return bundledRigArtwork().map(({ key, thumbnail, group, detail }) => ({
    key, thumbnail, racer: group, title: `${detail} · Built-in`,
  }))
}

export async function artworkInventory(client: RacerClient) {
  const [avatars, cards, racers] = await Promise.all([client.listArtwork('avatar'), client.listArtwork('racer-card'), client.listRacers()])
  const rows = [...uploaded([...avatars, ...cards], racers), ...bundled()]
  const keys = rows.filter(row => row.art?.kind !== 'avatar').map(row => row.key)
  const [remote, local] = await Promise.allSettled([client.rigs.status(keys), listLayeredRigDraftKeys()])
  const drafts = new Set(local.status === 'fulfilled' ? local.value : [])
  for (const row of rows) {
    if (row.art?.kind === 'avatar') continue
    row.local = drafts.has(row.key)
    const matches = remote.status === 'fulfilled' ? remote.value.filter(rig => rig.key === row.key) : []
    row.unavailable = remote.status === 'rejected' || matches.length > 1
    if (matches[0] && !row.unavailable) row.rig = matches[0]
  }
  return rows.filter(row => row.art || row.rig || row.local)
}
