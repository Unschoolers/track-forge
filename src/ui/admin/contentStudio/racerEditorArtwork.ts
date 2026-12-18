import '@/styles/results-menu.css'
import '@/styles/racer-preview.css'
import { element } from '@/ui/dom'
import type { AssetRef } from '@/domain/contentStudio/racers'
import type { StudioRarity, StudioRecord } from '@/domain/contentStudio/catalog'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { importStudioArtwork } from './artworkImport'
import type { RacerClient } from './racerClient'

export function createRacerEditorPreview(asset: StudioRecord, rarity: StudioRarity): HTMLElement {
  if (asset.content.kind !== 'racer-card') throw new Error('Selected asset is not a racer card.')
  const car = asset.content.car
  const reward = { kind: 'card' as const, car, rarity, preview: true, revealed: true, award: { ...RACER_CARD_FEATURES[rarity].preview, car, week: PODIUM_CUP_START, revealed: true } }
  const artwork = asset.content.artwork.type === 'upload' ? asset.content.artwork.dataUrl : undefined
  const node = createRewardReveal(reward, () => {}, undefined, true, { fullscreen: false, neutral: false, ...(artwork ? { artworkOverride: artwork } : {}) })
  node.querySelector('.racer-reveal-actions')?.remove()
  return node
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
    async show(ref: AssetRef | undefined, rarity: StudioRarity) {
      const token = ++generation; host.replaceChildren()
      if (!ref) { host.append(element('p', '', 'Add Common artwork to preview this card.')); return }
      try {
        const key = `${ref.id}@${ref.revision}`
        const asset = cache.get(key) ?? await client.readAsset(ref)
        cache.set(key, asset)
        if (!disposed && token === generation) host.append(createRacerEditorPreview(asset, rarity))
      } catch (error) { if (!disposed && token === generation) host.append(element('p', '', error instanceof Error ? error.message : 'Could not load artwork.')) }
    },
  }
}
