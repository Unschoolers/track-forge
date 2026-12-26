import { createToggleRow } from '@/ui/components/toggleRow'

export function createGhostToggle(showGhost: boolean | undefined, toggle: () => void): HTMLElement {
  const label = 'Show ghost'
  const row = createToggleRow(label, 'Display the ghost opponent on the track.', showGhost !== false, 'toggle-show-ghost', toggle)
  row.querySelector('button')?.setAttribute('aria-label', label)
  return row
}
