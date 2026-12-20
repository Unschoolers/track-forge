import '@/styles/player-topper.css'
import '@/styles/results-menu.css'
import '@/styles/racer-preview.css'
import type { StudioContent } from '@/domain/contentStudio/catalog'
import { ANTENNA } from '@/presentation/topperAtlas'
import { vehicleBitmapBounds, vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { DEFAULT_PLAYER_IDENTITY, type TopperColor } from '@/application/multiplayer/playerIdentity'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { RACER_CARD_FEATURES } from '@/domain/progression/racerCards'
import type { RewardReveal } from '@/domain/progression/rewardReveal'
import { createRaceReaction } from '@/ui/components/raceReaction'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRacerEditorPreview } from './racerEditorArtwork'
import { createBundledReactionVisual } from './studioBundledReaction'
import { createBundledTopperVisual, createTopperColorSelector } from './studioBundledTopper'
import './collectiblePreview.css'

const FULL_PERCENT = 100
let animationId = 0

function animateSprite(visual: HTMLElement, frames: number, columns: number, fps: number): void {
  const rows = Math.ceil(frames / columns)
  const name = `studio-sprite-${animationId++}`
  const keyframes = Array.from({ length: frames }, (_, frame) => {
    const x = columns > 1 ? (frame % columns) * FULL_PERCENT / (columns - 1) : 0
    const y = rows > 1 ? Math.floor(frame / columns) * FULL_PERCENT / (rows - 1) : 0
    return `${frame * FULL_PERCENT / frames}% { background-position: ${x}% ${y}%; }`
  }).join('\n')
  const style = element('style')
  style.textContent = `@media (prefers-reduced-motion: no-preference) { @keyframes ${name} { ${keyframes} } .studio-collectible-preview .studio-uploaded-sprite.${name} { animation: ${name} ${frames / fps}s steps(1, end) infinite; } }`
  visual.append(style)
  visual.classList.add(name)
  visual.style.backgroundSize = `${columns * FULL_PERCENT}% ${rows * FULL_PERCENT}%`
}

function topperContext(content: StudioContent, visual: HTMLElement): HTMLElement {
  const preview = element('div', 'topper-preview studio-topper-context')
  const selected = element('div', 'topper-preview-selected')
  const emblem = element('div', 'topper-preview-emblem')
  emblem.append(visual.cloneNode(true))
  selected.append(emblem)
  const track = element('div', 'topper-preview-track')
  const bounds = vehicleBitmapBounds(content.car)
  const length = bounds.width
  track.style.setProperty('--mount-top', `${FULL_PERCENT * (bounds.x + length - ANTENNA.mountX) / length}%`)
  track.style.setProperty('--tip-left', `${50 + FULL_PERCENT * ANTENNA.tipY / length}%`)
  track.style.setProperty('--mast', `${FULL_PERCENT * (ANTENNA.mountY - ANTENNA.tipY) / length}%`)
  track.style.setProperty('--ornament', `${FULL_PERCENT * ANTENNA.size / length}%`)
  const marker = element('div', 'topper-preview-race-marker')
  marker.append(visual)
  const car = element('img', 'topper-preview-car')
  car.src = vehicleBitmapUrl(content.car)
  car.alt = ''
  car.draggable = false
  track.append(marker, car)
  preview.append(selected, track)
  preview.setAttribute('role', 'img')
  preview.setAttribute('aria-label', `${content.label} topper on stationary ${content.car} car, preview only`)
  return preview
}

type CosmeticOptions = { topperColor?: TopperColor; onTopperColor?: (color: TopperColor) => void }
function appendTopperPreview(root: HTMLElement, content: StudioContent, visual: HTMLElement, options: CosmeticOptions): void {
  let context = topperContext(content, visual)
  root.append(context)
  if (content.artwork.type !== 'bundled') return
  root.append(createTopperColorSelector(options.topperColor ?? DEFAULT_PLAYER_IDENTITY.color, color => {
    const marker = createBundledTopperVisual(content.id, color); if (!marker) return
    const next = topperContext(content, marker); context.replaceWith(next); context = next
    options.onTopperColor?.(color)
  }))
}
function cosmeticVisual(content: StudioContent, color?: TopperColor): HTMLElement {
  if (content.artwork.type === 'bundled') {
    const visual = content.kind === 'reaction' ? createBundledReactionVisual(content.id) : createBundledTopperVisual(content.id, color)
    if (!visual) throw new Error('Unknown bundled cosmetic.')
    return visual
  }
  const visual = content.kind === 'reaction' ? createRaceReaction('smile') : createTopperMarker(DEFAULT_PLAYER_IDENTITY)
  const { dataUrl, width, height } = content.artwork
  const frames = content.kind === 'reaction' ? Math.max(1, content.frames ?? 1) : 1
  const columns = content.kind === 'reaction' ? content.columns ?? frames : 1
  const rows = Math.ceil(frames / columns)
  visual.classList.add('studio-uploaded-sprite')
  visual.style.backgroundImage = `url("${dataUrl}")`
  visual.style.backgroundPosition = '0% 0%'
  visual.style.aspectRatio = `${width / columns} / ${height / rows}`
  if (content.kind === 'reaction') visual.style.height = 'auto'
  animateSprite(visual, frames, columns, Math.max(1, content.fps ?? 1))
  return visual
}
function appendCosmeticPreview(root: HTMLElement, content: StudioContent, options: CosmeticOptions): void {
  const visual = cosmeticVisual(content, options.topperColor)
  visual.setAttribute('role', 'img')
  visual.setAttribute('aria-label', content.label)
  visual.removeAttribute('aria-hidden')
  if (content.kind === 'topper') appendTopperPreview(root, content, visual, options)
  else {
    const stage = element('div', 'nearby-reaction-stage studio-reaction-context')
    visual.classList.add('nearby-reaction-emoji')
    stage.append(visual); root.append(stage)
  }
  root.append(element('span', 'studio-preview-label', `Preview only · ${content.label}`))
}

function backgroundCrops(artwork: string): HTMLElement {
  const crops = element('div', 'studio-background-crops')
  for (const title of ['Cup', 'Season Pass']) {
    const figure = element('figure')
    const scene = element('img')
    scene.src = artwork; scene.alt = ''
    figure.append(scene, element('figcaption', 'studio-preview-label', title))
    crops.append(figure)
  }
  return crops
}

/** A purely presentational preview; it never creates or equips an award. */
export function createStudioCollectiblePreview(content: StudioContent, options: CosmeticOptions = {}): HTMLElement {
  const root = createUiSurface('section', 'studio-collectible-preview', 'artwork')
  root.setAttribute('aria-label', `${content.label} preview`)
  const artwork = content.artwork.type === 'upload' ? content.artwork.dataUrl : undefined
  if (content.kind === 'card-background') {
    if (!artwork) throw new Error('Choose an uploaded background.')
    root.append(backgroundCrops(artwork))
  } else if (content.kind === 'racer-card') {
    const preview = createRacerEditorPreview({ content, revision: '', state: 'draft', updatedAt: 0 }, content.rarity)
    root.append(preview)
    const replay = button('Replay reveal', 'studio-replay-reveal', () => {
      const award = { ...RACER_CARD_FEATURES[content.rarity].preview, car: content.car, week: PODIUM_CUP_START, revealed: false }
      const reward: RewardReveal = { kind: 'card', car: content.car, rarity: content.rarity, preview: true, revealed: false, award }
      const reveal = createRewardReveal(reward, () => root.querySelector('.studio-replay')?.remove(), undefined, false, { fullscreen: false, neutral: false, ...(artwork ? { artworkOverride: artwork } : {}) })
      root.querySelector('.studio-replay')?.remove()
      const section = createUiSurface('section', 'studio-replay', 'artwork')
      section.setAttribute('aria-label', 'Simulated reward reveal')
      section.append(reveal)
      root.append(section)
    })
    root.append(replay)
  } else if (content.kind === 'avatar') {
    const base = { car: content.car, rarity: content.rarity, preview: true, revealed: false } as const
    const reward: RewardReveal = { ...base, kind: 'avatar', outfitId: '', label: content.label }
    const renderReveal = (): void => {
      const reveal = createRewardReveal(reward, renderReveal, undefined, false, { fullscreen: false, neutral: false, continueLabel: 'Replay reveal', ...(artwork ? { artworkOverride: artwork } : {}) })
      const previous = root.querySelector('.racer-reveal')
      if (previous) previous.replaceWith(reveal)
      else root.append(reveal)
    }
    renderReveal()
    root.append(createRacerPortrait(content.label, { car: content.car, rarity: content.rarity }, artwork))
  } else {
    appendCosmeticPreview(root, content, options)
  }
  return root
}
