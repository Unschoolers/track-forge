import { isCarId, type CarId } from '../carId.js'
import { isStarterAvatarId } from '../progression/starterAvatars.js'
import type { GiftingPolicy } from '../progression/gifting.js'
import { STUDIO_RARITIES, type StudioRarity } from './catalog.js'
import { decodeAssetRef, type AssetRef } from './cardBackground.js'
import { decodeRacerScenes, resolveRacerScene, type CardScene, type RacerScenes } from './cardScenes.js'

export type { AssetRef } from './cardBackground.js'
export type RacerAvatar = AssetRef | { readonly starterId: string } | { readonly car: CarId; readonly rarity: StudioRarity }
export type BundledRacerCard = { readonly car: CarId; readonly rarity: 'Common' | 'Legendary' }
export type RacerCardSource = AssetRef | BundledRacerCard
export type RacerIdentity = { readonly id: string; readonly label: string; readonly avatar: RacerAvatar; readonly avatarVariants?: Readonly<Partial<Record<StudioRarity, RacerAvatar>>> }
export type RacerRef = RacerIdentity & AssetRef & { readonly bundledCards?: Readonly<Partial<Record<StudioRarity, BundledRacerCard>>> }
export type RacerDefinition = RacerIdentity & { readonly scenes?: RacerScenes; readonly cards: Readonly<Partial<Record<StudioRarity, RacerCardSource>>> }
export interface RacerRecord {
  readonly definition: RacerDefinition
  readonly revision: string
  readonly state: 'draft' | 'published'
  readonly updatedAt: number
}

// Studio artwork is a variant of the existing placement reward. A published
// definition alone must never authorize gifts or a competitive achievement.
export const STUDIO_RACER_GIFTING = 'not-giftable' satisfies GiftingPolicy

function fields(raw: unknown, keys: readonly string[]): Record<string, unknown> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw) || Object.keys(raw).some(key => !keys.includes(key))) throw new Error('Unexpected racer fields.')
  return raw as Record<string, unknown>
}

function revision(value: unknown): string {
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) throw new Error('Invalid racer revision.')
  return value
}

function asset(raw: unknown): AssetRef {
  const ref = decodeAssetRef(raw)
  if (!ref) throw new Error('Invalid artwork reference.')
  return ref
}

function avatar(raw: unknown): RacerAvatar {
  if (raw && typeof raw === 'object' && 'starterId' in raw) {
    const value = fields(raw, ['starterId'])
    if (!isStarterAvatarId(value.starterId)) throw new Error('Unknown starter avatar.')
    return { starterId: value.starterId }
  }
  if (raw && typeof raw === 'object' && 'car' in raw) {
    const value = fields(raw, ['car', 'rarity'])
    const rarity = STUDIO_RARITIES.find(tier => tier === value.rarity)
    if (!isCarId(value.car) || !rarity) throw new Error('Unknown Cup avatar.')
    return { car: value.car, rarity }
  }
  return asset(raw)
}

function bundledCard(raw: unknown): BundledRacerCard {
  const value = fields(raw, ['car', 'rarity'])
  if (!isCarId(value.car) || (value.rarity !== 'Common' && value.rarity !== 'Legendary')) throw new Error('Invalid bundled racer card.')
  return { car: value.car, rarity: value.rarity }
}
function card(raw: unknown): RacerCardSource {
  return raw && typeof raw === 'object' && 'car' in raw ? bundledCard(raw) : asset(raw)
}
function variants(raw: unknown): Partial<Record<StudioRarity, RacerAvatar>> {
  const values = fields(raw, STUDIO_RARITIES.filter(tier => tier !== 'Common'))
  const result: Partial<Record<StudioRarity, RacerAvatar>> = {}
  for (const tier of STUDIO_RARITIES) if (Object.hasOwn(values, tier)) result[tier] = avatar(values[tier])
  return result
}
function bundledCards(raw: unknown): Partial<Record<StudioRarity, BundledRacerCard>> {
  const values = fields(raw, STUDIO_RARITIES)
  const result: Partial<Record<StudioRarity, BundledRacerCard>> = {}
  for (const tier of STUDIO_RARITIES) if (Object.hasOwn(values, tier)) result[tier] = bundledCard(values[tier])
  return result
}

function identity(value: Record<string, unknown>): RacerIdentity {
  if (typeof value.id !== 'string' || value.id.length > 48 || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.id)) throw new Error('Invalid racer identifier.')
  if (typeof value.label !== 'string' || value.label.trim() !== value.label || !value.label || value.label.length > 80) throw new Error('Enter a racer name of up to 80 characters.')
  return { id: value.id, label: value.label, avatar: avatar(value.avatar), ...(Object.hasOwn(value, 'avatarVariants') ? { avatarVariants: variants(value.avatarVariants) } : {}) }
}

export function decodeRacerDefinition(raw: unknown): RacerDefinition {
  const value = fields(raw, ['id', 'label', 'avatar', 'avatarVariants', 'cards', 'scenes'])
  const images = fields(value.cards, STUDIO_RARITIES)
  const cards: Partial<Record<StudioRarity, RacerCardSource>> = {}
  for (const rarity of STUDIO_RARITIES) if (Object.hasOwn(images, rarity)) cards[rarity] = card(images[rarity])
  return { ...identity(value), cards, ...(Object.hasOwn(value, 'scenes') ? { scenes: decodeRacerScenes(value.scenes) } : {}) }
}

export function decodeRacerRef(raw: unknown): RacerRef {
  const value = fields(raw, ['id', 'label', 'avatar', 'avatarVariants', 'revision', 'bundledCards'])
  return { ...identity(value), revision: revision(value.revision), ...(Object.hasOwn(value, 'bundledCards') ? { bundledCards: bundledCards(value.bundledCards) } : {}) }
}

export function decodeRacerRecord(raw: unknown): RacerRecord {
  const value = fields(raw, ['definition', 'revision', 'state', 'updatedAt'])
  const definition = decodeRacerDefinition(value.definition)
  if (value.state !== 'draft' && value.state !== 'published') throw new Error('Invalid racer state.')
  if (value.state === 'published' && !definition.cards.Common) throw new Error('A published racer requires Common artwork.')
  if (typeof value.updatedAt !== 'number' || !Number.isSafeInteger(value.updatedAt) || value.updatedAt < 0) throw new Error('Invalid racer timestamp.')
  return { definition, revision: revision(value.revision), state: value.state, updatedAt: value.updatedAt }
}

export function racerRef(record: RacerRecord): RacerRef {
  const { id, label, avatar, avatarVariants } = record.definition
  const bundled: Partial<Record<StudioRarity, BundledRacerCard>> = {}
  for (const tier of STUDIO_RARITIES) {
    const source = cardAsset(record.definition, tier)
    if (source && 'car' in source) bundled[tier] = source
  }
  return { id, label, avatar, ...(avatarVariants !== undefined ? { avatarVariants } : {}), revision: record.revision, ...(Object.keys(bundled).length ? { bundledCards: bundled } : {}) }
}

export function avatarAsset(identity: Pick<RacerIdentity, 'avatar' | 'avatarVariants'>, rarity: StudioRarity): RacerAvatar {
  return identity.avatarVariants?.[rarity] ?? identity.avatar
}

export function cardAsset(definition: RacerDefinition, rarity: StudioRarity): RacerCardSource | undefined {
  return definition.cards[rarity] ?? definition.cards.Common
}

/** Keep scene metadata out of legacy Cup receipts and release only resolved, immutable scenes. */
export function publishedRacerScenes(definition: RacerDefinition): RacerScenes {
  const scenes: Partial<Record<StudioRarity, CardScene>> = {}
  for (const tier of STUDIO_RARITIES) {
    const scene = resolveRacerScene(definition.scenes, tier, !definition.cards[tier])
    if (scene.background || scene.framing) scenes[tier] = scene
  }
  return scenes
}
