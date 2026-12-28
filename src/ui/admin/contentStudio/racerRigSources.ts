import { CAR_IDS, type CarId } from '@/domain/carId'
import type { StudioRarity, StudioSummary } from '@/domain/contentStudio/catalog'
import type { AssetRef, RacerRecord } from '@/domain/contentStudio/racers'
import { WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { racerArtwork } from '@/presentation/racerArtwork'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import type { RacerClient } from './racerClient'
import { artIdentity, racerIdentity } from './racerIdentity'

export interface RigArtwork {
  readonly key: string
  readonly label: string
  readonly url: string
}

export interface RigArtworkOption {
  readonly key: string
  readonly label: string
  readonly group: string
  readonly detail: string
  readonly rarity: StudioRarity
  readonly thumbnail?: string | undefined
  readonly identity?: RigArtworkIdentity
  load(): Promise<RigArtwork>
}

interface RigArtworkIdentity {
  readonly revision: string
  readonly racerIds: readonly string[] | undefined
}

const rarities = ['Common', 'Legendary'] as const
type Rarity = (typeof rarities)[number]

function builtIn(key: string, group: string, detail: string, rarity: Rarity, url: string): RigArtworkOption {
  const label = `${group} · ${detail}`
  return { key, label, group, detail, rarity, thumbnail: url, load: async () => ({ key, label, url }) }
}

function cup(car: CarId, rarity: Rarity): RigArtworkOption {
  const suffix = rarity === 'Legendary' ? '-legendary' : ''
  return builtIn(`src/assets/avatars/s1-${car}${suffix}.webp`, WINTER_DRIVER_LABEL[car], `Cup · ${rarity}`, rarity, racerArtwork(car, rarity))
}

function winter(car: CarId, rarity: Rarity): RigArtworkOption {
  return builtIn(`src/assets/seasonal/winter-legends-2026/cards/${rarity.toLowerCase()}/${car}.webp`,
    WINTER_DRIVER_LABEL[car], `Winter Legends · ${rarity}`, rarity, winterCardArtwork(car, rarity))
}

export function bundledRigArtwork(): readonly RigArtworkOption[] {
  return CAR_IDS.flatMap(car => rarities.flatMap(rarity => [cup(car, rarity), winter(car, rarity)]))
}

type ArtClient = Pick<RacerClient, 'listAssets' | 'listRacers' | 'readAsset'>
const uploadedKey = ({ id, revision }: AssetRef) => `upload:${id}@${revision}`

function racerIdsByArtwork(records: readonly RacerRecord[]) {
  const links = new Map<string, Set<string>>()
  for (const { definition } of records) {
    for (const card of Object.values(definition.cards)) {
      if (!card || !('id' in card)) continue
      const key = uploadedKey(card)
      const ids = links.get(key) ?? new Set<string>()
      ids.add(definition.id)
      links.set(key, ids)
    }
  }
  return links
}

export function rigArtworkIdentifiers(option: RigArtworkOption | undefined): string[] {
  const identity = option?.identity
  if (!identity) return []
  const artId = artIdentity(identity)
  if (!identity.racerIds) return [artId, 'Racer IDs unavailable']
  if (!identity.racerIds.length) return [artId, 'No racer linked']
  return [artId, ...identity.racerIds.map(id => racerIdentity({ id }))]
}

export function matchesRigArtwork(option: RigArtworkOption, query: string): boolean {
  return [option.label, option.identity?.revision, ...rigArtworkIdentifiers(option)]
    .some(value => value?.toLowerCase().includes(query))
}

function uploaded(client: ArtClient, item: StudioSummary, racerIds: readonly string[] | undefined): RigArtworkOption {
  const key = uploadedKey(item)
  const label = `${item.label} · ${item.rarity}`
  return {
    key, label, group: 'Saved artwork', detail: label, rarity: item.rarity, thumbnail: item.thumbnail?.dataUrl,
    identity: { revision: item.revision, racerIds },
    async load() {
      const { content, revision } = await client.readAsset({ id: item.id, revision: item.revision })
      if (revision !== item.revision || content.id !== item.id || content.kind !== 'racer-card' || content.artwork.type !== 'upload') {
        throw new Error('Selected racer artwork is unavailable.')
      }
      return { key, label, url: content.artwork.dataUrl }
    },
  }
}

/** List only metadata; retrieve full-size art on demand for the exact revision. */
export async function savedRigArtwork(client: ArtClient): Promise<readonly RigArtworkOption[]> {
  const [items, racers] = await Promise.all([
    client.listAssets('racer-card'),
    client.listRacers().then(racerIdsByArtwork, () => undefined),
  ])
  const options = new Map<string, RigArtworkOption>()
  for (const item of items) {
    if (item.kind !== 'racer-card') continue
    const ids = racers ? [...racers.get(uploadedKey(item)) ?? []].sort() : undefined
    const choice = uploaded(client, item, ids)
    options.set(choice.key, choice)
  }
  return [...options.values()]
}
