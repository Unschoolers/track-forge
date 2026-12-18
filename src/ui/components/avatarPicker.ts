import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { button, createUiSurface, element } from '@/ui/dom'

export function createAvatarPicker(
  options: readonly { id: string; label: string; portrait: ProfileAvatar }[],
  selected: string | null,
  select: (id: string | null) => void,
  disabled = false,
): HTMLElement {
  const grid = createUiSurface('div', 'avatar-picker', 'dense')
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', 'Profile avatar')
  const choices = [{ id: null, label: 'No avatar', portrait: undefined }, ...options]
  for (const choice of choices) {
    const item = button('', 'choose-avatar', () => {
      for (const child of grid.querySelectorAll('button')) {
        child.setAttribute('aria-pressed', String(child === item))
        child.classList.toggle('active', child === item)
      }
      select(choice.id)
    }, choice.portrait ? 'setup-choice avatar-picker-choice' : 'setup-choice avatar-picker-initial')
    item.disabled = disabled
    item.setAttribute('aria-label', choice.label)
    item.setAttribute('aria-pressed', String(choice.id === selected))
    item.classList.toggle('active', choice.id === selected)
    if (choice.portrait) item.append(createRacerPortrait(choice.label, choice.portrait), element('span', 'avatar-picker-label', choice.label))
    else item.textContent = choice.label
    grid.append(item)
  }
  return grid
}
