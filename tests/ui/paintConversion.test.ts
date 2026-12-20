import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { createPaintInventory } from '@/domain/progression/carPaint'
import { newQuestLedger } from '@/domain/progression/quests'

it('offers conversion only on eligible My Paints tiles and spends only after Yes', () => {
  const convert = vi.fn()
  const ledger = { ...newQuestLedger(0), inventory: { ...createPaintInventory(), cyan: 10, turquoise: 100, violet: 9, silver: 10 }, balance: 129,
    paintGarage: { blue: { owned: ['cyan', 'violet', 'silver'] as const, equipped: 'cyan' as const } } }
  const snapshot = { ledger, error: null }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn(), convert }, { notice: null, initialPaint: snapshot })
  const action = (id: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)
  action('garage-paint-tab')?.click()
  expect(action('paint-convert-select-cyan')).toBeNull()
  action('garage-collection-tab')?.click()
  expect(action('paint-convert-select-turquoise')).toBeNull()
  expect(action('paint-convert-select-violet')).toBeNull()
  expect(action('paint-convert-select-silver')).toBeNull()
  requireFixture(action('paint-convert-select-cyan')).click()
  expect(action('paint-convert-open')).not.toBeNull()
  expect(action('paint-convert-max')).toBeNull()
  expect(modal.textContent).toContain('10 Lime cans → 1 Turquoise can')
  requireFixture(action('paint-convert-open')).click()
  expect(modal.textContent).toContain('Are you sure?')
  requireFixture(action('paint-convert-no')).click()
  expect(convert).not.toHaveBeenCalled()
  requireFixture(action('paint-convert-select-cyan')).click()
  requireFixture(action('paint-convert-open')).click()
  requireFixture(action('paint-convert-yes')).click()
  expect(convert).toHaveBeenCalledExactlyOnceWith('blue', 'cyan', 1)
  refreshGarageModal(modal, { ...snapshot, readOnly: true }, null)
  expect(action('paint-convert-select-cyan')).toBeNull()
})

function collectionWithSpareCans() {
  const convert = vi.fn()
  const inventory = { ...createPaintInventory(), cyan: 107, turquoise: 35 }
  const ledger = { ...newQuestLedger(0), inventory, balance: 142,
    paintGarage: { blue: { owned: ['cyan', 'turquoise'] as const, equipped: 'cyan' as const } } }
  const collection = createPaintCollection(ledger, convert)
  const action = (id: string) => requireFixture(collection.querySelector<HTMLButtonElement>(`[data-action="paint-convert-${id}"]`))
  action('select-cyan').click()
  return { action, collection, convert, inventory }
}

it('previews the chosen lots, permits fine adjustments and submits exactly the confirmed amount', () => {
  const { action, collection, convert, inventory } = collectionWithSpareCans()
  const range = requireFixture(collection.querySelector<HTMLInputElement>('input[type="range"]'))
  expect(action('decrease').disabled).toBe(true)
  range.value = '5'
  range.dispatchEvent(new Event('input'))
  action('increase').click()
  expect(collection.textContent).toContain('60 Lime cans → 6 Turquoise cans')
  expect(collection.textContent).toContain('47 Lime cans left')
  action('open').click()
  expect(collection.textContent).toContain('60 Lime cans → 6 Turquoise cans')
  expect(collection.querySelector('input[type="range"]')).toBeNull()
  expect(convert).not.toHaveBeenCalled()
  action('yes').click()
  expect(convert).toHaveBeenCalledExactlyOnceWith('blue', 'cyan', 6)
  expect(inventory.cyan).toBe(107)
})

it('Max keeps the remainder and switching source resets the preview without spending', () => {
  const { action, collection, convert } = collectionWithSpareCans()
  action('max').click()
  expect(action('increase').disabled).toBe(true)
  expect(collection.textContent).toContain('100 Lime cans → 10 Turquoise cans')
  expect(collection.textContent).toContain('7 Lime cans left')
  action('decrease').click()
  expect(collection.textContent).toContain('90 Lime cans → 9 Turquoise cans')
  action('select-turquoise').click()
  expect(action('select-cyan').getAttribute('aria-pressed')).toBe('false')
  expect(collection.textContent).toContain('10 Turquoise cans → 1 Violet can')
  action('max').click()
  action('open').click()
  expect(collection.textContent).toContain('30 Turquoise cans → 3 Violet cans')
  action('no').click()
  expect(convert).not.toHaveBeenCalled()
  action('select-cyan').click()
  action('max').click()
  action('open').click()
  action('yes').click()
  expect(convert).toHaveBeenCalledExactlyOnceWith('blue', 'cyan', 10)
})
