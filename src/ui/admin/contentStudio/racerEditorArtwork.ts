import '@/styles/results-menu.css'
import '@/styles/racer-preview.css'
import '@/styles/title-font.css'
import '@/styles/racer-collection-card.css'
import { element } from '@/ui/dom'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerArtwork, racerPortrait } from '@/presentation/racerArtwork'
import type { RacerCardSource, BundledRacerCard, RacerAvatar, RacerDefinition } from '@/domain/contentStudio/racers'
import { resolveRacerScene } from '@/domain/contentStudio/cardScenes'
import { applyCupScene } from '@/ui/components/cardScene'
import type { StudioRarity, StudioRecord } from '@/domain/contentStudio/catalog'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { importStudioArtwork } from './artworkImport'
import type { RacerClient } from './racerClient'

export function builtInPortrait(avatar: RacerAvatar): string | undefined {
  if ('starterId' in avatar) return starterAvatarArtwork(avatar.starterId)
  if ('car' in avatar) return racerPortrait(avatar.car, avatar.rarity)
  return undefined
}

export async function loadRacerPortrait(client: Pick<RacerClient, 'readAsset'>, avatar: RacerAvatar): Promise<string> {
  if ('id' in avatar) {
    const { content } = await client.readAsset(avatar)
    if (content.kind === 'avatar' && content.artwork.type === 'upload') return content.artwork.dataUrl
  } else {
    const portrait = builtInPortrait(avatar)
    if (portrait) return portrait
  }
  throw new Error('Avatar artwork unavailable.')
}

export function createRacerEditorPreview(asset: StudioRecord, rarity: StudioRarity, artworkOverride?: string): HTMLElement {
  if (asset.content.kind !== 'racer-card') throw new Error('Selected asset is not a racer card.')
  const car = asset.content.car
  const reward = { kind: 'card' as const, car, rarity, preview: true, revealed: true, award: { ...RACER_CARD_FEATURES[rarity].preview, car, week: PODIUM_CUP_START, revealed: true } }
  const artwork = artworkOverride ?? (asset.content.artwork.type === 'upload' ? asset.content.artwork.dataUrl : undefined)
  const node = createRewardReveal(reward, () => {}, undefined, true, { fullscreen: true, neutral: true, ...(artwork ? { artworkOverride: artwork } : {}) })
  node.classList.add('racer-card-preview')
  const rank = node.querySelector('.racer-card-rank')
  if (rank) {
    rank.setAttribute('aria-label', `Example rank ${reward.award.rank}`)
    rank.textContent = `World #${reward.award.rank}`
  }
  node.querySelector('.racer-reveal-actions')?.remove()
  return node
}

export function createBundledRacerPreview(source: BundledRacerCard, rarity: StudioRarity): HTMLElement {
  const asset: StudioRecord = { content: { id: 'bundled', kind: 'racer-card', label: 'Racer', car: source.car, rarity: source.rarity, artwork: { type: 'bundled' } }, revision: '', state: 'draft', updatedAt: 0 }
  return createRacerEditorPreview(asset, rarity, racerArtwork(source.car, source.rarity))
}

export async function uploadRacerCard(client: RacerClient, file: File, id: string, name: string, rarity: StudioRarity): Promise<StudioRecord> {
  const artwork = await importStudioArtwork(file, { normalize: true })
  return client.saveAsset({ id: `racer-card:${id}-${rarity.toLowerCase().replaceAll(' ', '-')}`, kind: 'racer-card', label: name.trim() || 'Racer', rarity, car: 'yellow', artwork })
}

export function racerPreviewController(host: HTMLElement, client: RacerClient) {
  const cache = new Map<string, StudioRecord>()
  let generation = 0, disposed = false
  return {
    remember: (record: StudioRecord) => cache.set(`${record.content.id}@${record.revision}`, record),
    dispose: () => { disposed = true; generation++ },
    async show(ref: RacerCardSource | undefined, rarity: StudioRarity, definition: RacerDefinition) {
      const token = ++generation; host.replaceChildren()
      if (!ref) { host.append(element('p', 'racer-editor__placeholder', 'Card preview')); return }
      const scene = resolveRacerScene(definition.scenes, rarity, !definition.cards[rarity])
      function mount(node: HTMLElement) {
        applyCupScene(node, scene)
        host.append(node)
      }
      if ('car' in ref) { mount(createBundledRacerPreview(ref, rarity)); return }
      try {
        const key = `${ref.id}@${ref.revision}`
        const asset = cache.get(key) ?? await client.readAsset(ref)
        cache.set(key, asset)
        if (!disposed && token === generation) mount(createRacerEditorPreview(asset, rarity))
      } catch (error) { if (!disposed && token === generation) host.append(element('p', '', error instanceof Error ? error.message : 'Could not load artwork.')) }
    },
  }
}
