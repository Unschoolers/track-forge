import type { RacerCardSource } from '@/domain/contentStudio/racers'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createUiSurface, element } from '@/ui/dom'
import type { RacerClient } from './contentStudio/racerClient'
import { artIdentity } from './contentStudio/racerIdentity'
import './cupRewardArtworkPreview.css'

export function createCupArtworkPreview(label: string, placeholder: string) {
  const figure = element('figure', 'admin-cup-art-preview')
  const viewport = createUiSurface('div', 'admin-cup-art-preview-viewport', 'artwork')
  viewport.textContent = placeholder
  const caption = element('figcaption', 'admin-muted')
  figure.append(element('strong', '', label), viewport, caption)
  function show(src: string, name: string, revision?: string) {
    const image = element('img')
    image.alt = name
    image.decoding = 'async'
    image.src = src
    viewport.replaceChildren(image)
    caption.textContent = revision ? `${name} · ${artIdentity({ revision })}` : name
  }
  function clear(message: string) {
    viewport.textContent = message
    caption.textContent = ''
  }
  return { figure, show, clear }
}

export async function readCupArtworkPreview(source: RacerCardSource, client?: Pick<RacerClient, 'readAsset'>, legendaryOnly = false) {
  if ('car' in source) return { src: racerArtwork(source.car, source.rarity), label: `Bundled ${source.rarity}` }
  if (!client) throw new Error('The artwork catalog is unavailable.')
  const { content, revision, thumbnail } = await client.readAsset(source)
  if (content.kind !== 'racer-card' || content.artwork.type !== 'upload' || (legendaryOnly && content.rarity !== 'Legendary'))
    throw new Error('This card artwork is unavailable.')
  return { src: thumbnail?.dataUrl ?? content.artwork.dataUrl, label: content.label, revision }
}
