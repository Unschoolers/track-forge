// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'

it.each([
  ['green', '100%', '#222832'],
  ['black', '0%', '#32d65a'],
] as const)('renders the visual atlas cell while preserving the %s slot ID', (slot, y, swatch) => {
  const icon = createSprayCanIcon(slot)
  expect(icon).toBeInstanceOf(HTMLElement)
  expect(icon.getAttribute('data-paint-color')).toBe(slot)
  expect(icon.style.getPropertyValue('--can-x')).toBe('0%')
  expect(icon.style.getPropertyValue('--can-y')).toBe(y)
  expect(icon.style.getPropertyValue('--can-color')).toBe(swatch)
})
