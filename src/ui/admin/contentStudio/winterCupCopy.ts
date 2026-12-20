import { CAR_IDS, type CarId } from '@/domain/carId'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { DEFAULT_CARD_FRAMING } from '@/domain/contentStudio/cardFraming'
import type { CardScene } from '@/domain/contentStudio/cardScenes'
import type { RacerRecord } from '@/domain/contentStudio/racers'
import type { SeasonCardFraming } from '@/domain/progression/seasonCardFraming'
import { winterCardOutfit, WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { winterCardArtwork, winterPortrait } from '@/presentation/winterArtwork'
import { importStudioArtwork } from './artworkImport'
import type { RacerClient } from './racerClient'

const TIERS = ['Common', 'Legendary'] as const
type WinterTier = (typeof TIERS)[number]
type ArtworkKind = 'avatar' | 'racer-card'

export function winterCupId(car: CarId): string {
  return `cup-${FORGE_PASS.id}-${car}`
}

function assetId(kind: ArtworkKind, car: CarId, tier: WinterTier): string {
  return `${kind}:cup-${FORGE_PASS.id}-${car}-${tier.toLowerCase()}`
}

/** Recognize only the avatar IDs created by this copy action. */
export function winterCupAssetCar(id: string): CarId | undefined {
  return CAR_IDS.find(car => TIERS.some(tier => id === assetId('avatar', car, tier)))
}

async function artwork(kind: ArtworkKind, car: CarId, tier: WinterTier): Promise<StudioContent> {
  const url = kind === 'avatar' ? winterPortrait(car, tier) : winterCardArtwork(car, tier)
  const response = await fetch(url)
  if (!response.ok) throw new Error(`Could not load Winter Legends ${tier} ${kind} artwork.`)
  const blob = await response.blob()
  const file = new File([blob], `${car}-${tier.toLowerCase()}-${kind}.webp`, { type: 'image/webp' })
  return {
    id: assetId(kind, car, tier), kind, car, rarity: tier,
    label: `${FORGE_PASS.title} · ${WINTER_DRIVER_LABEL[car]} · ${tier} ${kind === 'avatar' ? 'avatar' : 'card'}`,
    artwork: await importStudioArtwork(file),
  }
}

function winterScene(snapshot: SeasonCardFraming, car: CarId, tier: WinterTier): CardScene {
  const outfit = winterCardOutfit(car, tier)
  const background = snapshot.backgrounds?.[outfit] ?? snapshot.background ?? 'hearth'
  return {
    background: typeof background === 'object' ? { ...background } : background,
    framing: { ...(snapshot.cards[outfit] ?? DEFAULT_CARD_FRAMING) },
  }
}

/** Copy bundled artwork and the current season placement into a separate private racer draft. */
export async function createWinterCupDraft(
  client: Pick<RacerClient, 'saveAsset' | 'saveRacer'>, car: CarId, snapshot: SeasonCardFraming,
): Promise<RacerRecord> {
  const scenes = { Common: winterScene(snapshot, car, 'Common'), Legendary: winterScene(snapshot, car, 'Legendary') }
  const uploads = await Promise.all(TIERS.map(async tier => ({
    tier,
    avatar: await artwork('avatar', car, tier),
    card: await artwork('racer-card', car, tier),
  })))
  const refs = []
  // Save in sequence to keep large card requests bounded and allow safe retries.
  for (const upload of uploads) {
    const avatar = await client.saveAsset(upload.avatar)
    const card = await client.saveAsset(upload.card)
    refs.push({ tier: upload.tier, avatar: { id: avatar.content.id, revision: avatar.revision },
      card: { id: card.content.id, revision: card.revision } })
  }
  const common = refs.find(ref => ref.tier === 'Common')
  const legendary = refs.find(ref => ref.tier === 'Legendary')
  if (!common || !legendary) throw new Error('Winter Legends artwork is incomplete.')
  return client.saveRacer({
    id: winterCupId(car), label: `${FORGE_PASS.title} · ${WINTER_DRIVER_LABEL[car]}`,
    avatar: common.avatar, avatarVariants: { Legendary: legendary.avatar },
    cards: { Common: common.card, Legendary: legendary.card }, scenes,
  })
}
