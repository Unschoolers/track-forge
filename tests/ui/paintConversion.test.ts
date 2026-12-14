import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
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
  expect(modal.textContent).toContain('10 Lime cans → 1 Turquoise can')
  requireFixture(action('paint-convert-open')).click()
  expect(modal.textContent).toContain('Are you sure?')
  requireFixture(action('paint-convert-no')).click()
  expect(convert).not.toHaveBeenCalled()
  requireFixture(action('paint-convert-select-cyan')).click()
  requireFixture(action('paint-convert-open')).click()
  requireFixture(action('paint-convert-yes')).click()
  expect(convert).toHaveBeenCalledExactlyOnceWith('blue', 'cyan')
  refreshGarageModal(modal, { ...snapshot, readOnly: true }, null)
  expect(action('paint-convert-select-cyan')).toBeNull()
})
