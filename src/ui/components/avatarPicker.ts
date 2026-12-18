import type { ProfileAvatar } from '@/domain/progression/profileAvatars'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { button, element } from '@/ui/dom'

export function createAvatarPicker(
  options: readonly { id: string; label: string; portrait: ProfileAvatar }[],
  selected: string | null,
  select: (id: string | null) => void,
  disabled = false,
): HTMLElement {
  const grid = element('div', 'avatar-picker')
  grid.setAttribute('role', 'group')
  grid.setAttribute('aria-label', 'Profile avatar')
  const choices = [{ id: null, label: 'No avatar', portrait: undefined }, ...options]
  for (const choice of choices) {
    const item = button('', 'choose-avatar', () => {
      for (const child of grid.querySelectorAll('button')) child.setAttribute('aria-pressed', String(child === item))
      select(choice.id)
    }, 'avatar-picker-choice')
    item.disabled = disabled
    item.setAttribute('aria-label', choice.label)
    item.setAttribute('aria-pressed', String(choice.id === selected))
    item.append(createRacerPortrait(choice.label, choice.portrait), element('span', 'avatar-picker-label', choice.label))
    grid.append(item)
  }
  return grid
}
