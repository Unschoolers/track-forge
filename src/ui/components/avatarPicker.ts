import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { button, createUiSurface, element } from '@/ui/dom'

type AvatarChoice = { id: string | null; label: string; portrait: ProfileAvatar | undefined }
type GalleryContext = { equipped: string | null; displayName: string }

function appendGalleryArtwork(item: HTMLButtonElement, choice: AvatarChoice, displayName: string): void {
  if (choice.portrait) {
    item.dataset.rarity = choice.portrait.rarity
    item.append(createRacerPortrait(choice.label, choice.portrait))
    return
  }
  const initial = Array.from(displayName.trim())[0]?.toLocaleUpperCase() ?? '—'
  const art = element('span', 'avatar-picker-empty', initial)
  art.setAttribute('aria-hidden', 'true')
  item.append(art)
}

function appendGalleryChoice(item: HTMLButtonElement, choice: AvatarChoice, gallery: GalleryContext): void {
  appendGalleryArtwork(item, choice, gallery.displayName)
  const details = element('span', 'avatar-picker-details')
  details.append(element('span', 'avatar-picker-label', choice.label))
  const descriptions: string[] = []
  if (choice.portrait) {
    details.append(element('span', 'avatar-picker-rarity', choice.portrait.rarity))
    descriptions.push(choice.portrait.rarity)
  }
  if (choice.id === gallery.equipped) {
    const status = choice.id === null ? 'Current' : 'Equipped'
    item.dataset.equipped = 'true'
    details.append(element('span', 'avatar-picker-equipped', status))
    descriptions.push(status)
  }
  item.setAttribute('aria-description', descriptions.join(', '))
  item.append(details)
}

function appendCompactChoice(item: HTMLButtonElement, choice: AvatarChoice): void {
  if (!choice.portrait) {
    item.textContent = choice.label
    return
  }
  item.append(createRacerPortrait(choice.label, choice.portrait), element('span', 'avatar-picker-label', choice.label))
}

function updateSelection(grid: HTMLElement, item: HTMLButtonElement): void {
  for (const child of grid.querySelectorAll('button')) {
    child.setAttribute('aria-pressed', String(child === item))
    child.classList.toggle('active', child === item)
  }
}

function galleryPriority(choice: AvatarChoice, equipped: string | null): number {
  if (choice.id === equipped) return 0
  return choice.portrait && 'starterId' in choice.portrait ? 2 : 1
}

export function createAvatarPicker(
  options: readonly { id: string; label: string; portrait: ProfileAvatar }[],
  selected: string | null,
  select: (id: string | null) => void,
  disabled = false,
  gallery?: GalleryContext,
): HTMLElement {
  const grid = createUiSurface('div', 'avatar-picker', 'dense')
  grid.classList.toggle('avatar-picker-gallery', gallery !== undefined)
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', 'Profile avatar')
  const ordered = gallery ? [...options].sort((a, b) => galleryPriority(a, gallery.equipped) - galleryPriority(b, gallery.equipped)) : options
  const choices = [{ id: null, label: 'No avatar', portrait: undefined }, ...ordered]
  for (const choice of choices) {
    const item = button('', 'choose-avatar', () => {
      updateSelection(grid, item)
      select(choice.id)
    }, choice.portrait ? 'setup-choice avatar-picker-choice' : 'setup-choice avatar-picker-initial')
    item.disabled = disabled
    item.setAttribute('aria-label', choice.label)
    item.setAttribute('aria-pressed', String(choice.id === selected))
    item.classList.toggle('active', choice.id === selected)
    if (gallery) appendGalleryChoice(item, choice, gallery)
    else appendCompactChoice(item, choice)
    grid.append(item)
  }
  return grid
}
