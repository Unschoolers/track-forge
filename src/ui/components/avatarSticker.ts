import { normalizeAvatarPlacement, type AvatarPlacement } from '@/application/avatarPlacement'
import { element } from '@/ui/dom'

/** Translate normalized placement into CSS variables; the artwork stays non-interactive. */
export function applyAvatarPlacement(image: HTMLImageElement, value?: AvatarPlacement): void {
  const placement = normalizeAvatarPlacement(value)
  image.hidden = placement.hidden
  image.style.setProperty('--avatar-x', `${placement.x * 100}%`)
  image.style.setProperty('--avatar-y', `${placement.y * 100}%`)
  image.style.setProperty('--avatar-scale', String(placement.scale))
}

export function createAvatarSticker(artwork: string, className: string, placement?: AvatarPlacement): HTMLImageElement {
  const image = element('img', `avatar-sticker ${className}`)
  image.src = artwork
  image.alt = ''
  image.draggable = false
  applyAvatarPlacement(image, placement)
  return image
}
