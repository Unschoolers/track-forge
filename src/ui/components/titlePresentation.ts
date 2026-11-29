import blue from '@/assets/title/startup-blue.webp'
import red from '@/assets/title/startup-red.webp'
import green from '@/assets/title/startup-green.webp'
import yellow from '@/assets/title/startup-yellow.webp'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { createTrackPreview } from '@/ui/modals/trackPreview'

const artwork = [blue, red, green, yellow] as const

/** Choose exactly once per boot; leave simulation randomness untouched. */
export function chooseTitleArtwork(random: () => number = Math.random): string {
  return artwork[Math.floor(random() * artwork.length)] ?? blue
}

let sessionArtwork: string | undefined

/** One visual identity per page lifetime, shared by startup and rebuilt home screens. */
export function getSessionTitleArtwork(): string {
  sessionArtwork ??= chooseTitleArtwork()
  return sessionArtwork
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
