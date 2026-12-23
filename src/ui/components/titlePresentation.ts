import type { RoadPath } from '@/domain/track/pathBuilder'
import { createTrackPreview } from '@/ui/modals/trackPreview'
import { titleArtworkByCar } from '@/presentation/titleArtwork'
export { titleArtworkByCar } from '@/presentation/titleArtwork'
const artwork = Object.values(titleArtworkByCar)

/** Choose exactly once per boot; leave simulation randomness untouched. */
export function chooseTitleArtwork(random: () => number = Math.random): string {
  return artwork[Math.floor(random() * artwork.length)] ?? titleArtworkByCar.blue
}

let sessionArtwork: string | undefined

/** One visual identity per page lifetime, shared by startup and every static menu. */
export function getSessionTitleArtwork(): string {
  sessionArtwork ??= chooseTitleArtwork()
  return sessionArtwork
}

/** Install the selected image once on the persistent app root, before mounting menus. */
export function applySessionTitleArtwork(root: HTMLElement): string {
  const selected = getSessionTitleArtwork()
  root.style.setProperty('--session-artwork-image', `url("${selected}")`)
  return selected
}

/** The last played circuit is independent of the decorative harbor scene. */
export function renderTitleCircuit(root: HTMLElement, name: string, path: RoadPath): void {
  const preview = createTrackPreview(path)
  const kicker = document.createElement('span')
  kicker.className = 'title-screen__circuit-kicker'
  kicker.textContent = 'Last played'
  const label = document.createElement('span')
  label.className = 'title-screen__circuit-name'
  label.textContent = name
  root.replaceChildren(preview, kicker, label)
  root.hidden = false
}
