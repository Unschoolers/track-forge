import { CAR_IDS, type CarId } from '@/domain/carId'
import type { StudioRarity, StudioSummary } from '@/domain/contentStudio/catalog'
import { WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { racerArtwork } from '@/presentation/racerArtwork'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import type { RacerClient } from './racerClient'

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
  load(): Promise<RigArtwork>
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

type ArtClient = Pick<RacerClient, 'listAssets' | 'readAsset'>
function uploaded(client: ArtClient, item: StudioSummary): RigArtworkOption {
  const key = `upload:${item.id}@${item.revision}`
  const label = `${item.label} · ${item.rarity} · ${item.revision.slice(0, 8)}`
  return {
    key, label, group: 'Saved artwork', detail: label, rarity: item.rarity, thumbnail: item.thumbnail?.dataUrl,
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
  const items = await client.listAssets('racer-card')
  const options = new Map<string, RigArtworkOption>()
  for (const item of items) {
    if (item.kind !== 'racer-card') continue
    const choice = uploaded(client, item)
    options.set(choice.key, choice)
  }
  return [...options.values()]
}
