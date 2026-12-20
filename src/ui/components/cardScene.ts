import type { CardBackground, CardScene } from '@/domain/contentStudio/cardScenes'
import { DEFAULT_CARD_FRAMING, type CardFraming } from '@/domain/contentStudio/cardFraming'
import type { StudioRarity } from '@/domain/contentStudio/catalog'
import type { RacerRef } from '@/domain/contentStudio/racers'
import { readRacerScene } from '@/infrastructure/racerScenes'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import '@/styles/card-scene.css'

const PERCENT = 100

/** Keep the artwork layer fixed while positioning only the driver. */
export function positionDriver(scene: HTMLElement, framing?: CardFraming): void {
  if (!framing) {
    delete scene.dataset.driverFramed
    for (const property of ['--driver-x', '--driver-y', '--driver-scale']) scene.style.removeProperty(property)
    return
  }
  scene.dataset.driverFramed = scene.hasAttribute('data-season-outfit') ? 'season' : 'cup'
  scene.style.setProperty('--driver-x', `${framing.x * PERCENT}%`)
  scene.style.setProperty('--driver-y', `${framing.y * PERCENT}%`)
  scene.style.setProperty('--driver-scale', String(framing.scale))
}

export function applyCardBackground(scene: HTMLElement, background?: CardBackground): void {
  if (!background) {
    delete scene.dataset.cupBackground
    scene.style.removeProperty('--card-background')
    return
  }
  const image = `url("${cardBackgroundUrl(background)}")`
  scene.style.setProperty('--card-background', image)
  if (scene.hasAttribute('data-season-outfit')) {
    const back = scene.closest('.racer-reveal-card')?.querySelector<HTMLElement>('.racer-reveal-back')
    back?.style.setProperty('--card-background', image)
  } else scene.dataset.cupBackground = background === 'circuit' ? 'circuit' : 'custom'
}

function cupFace(root: HTMLElement) {
  return root.matches('.racer-collection-card') ? root : root.querySelector<HTMLElement>('.racer-reveal-front')
}

export function applyCupScene(root: HTMLElement, scene: CardScene): void {
  const face = cupFace(root)
  if (!face || face.hasAttribute('data-season-outfit')) return
  applyCardBackground(face, scene.background)
  positionDriver(face, scene.framing ?? (scene.background ? DEFAULT_CARD_FRAMING : undefined))
}

/** The reward revision owns both the cutout and scene. Never reuse a response on a replacement card. */
export function showReleasedCupScene(root: HTMLElement, ref: RacerRef | undefined, rarity: StudioRarity): void {
  if (!ref) return
  const face = cupFace(root)
  // Collection builders construct detached tiles. Skip work for tiles discarded before mounting.
  queueMicrotask(() => {
    if (!face?.isConnected) return
    void readRacerScene(ref, rarity).then(scene => {
      if (face.isConnected && face === cupFace(root)) applyCupScene(root, scene)
    }).catch(error => console.warn('Using bundled Cup card scene.', error))
  })
}
