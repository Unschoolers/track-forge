// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { registerStudioSkin, studioSkinId } from '@/domain/progression/vehicleSkins'
import { newQuestLedger } from '@/domain/progression/quests'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { collectibleHistoryRows } from '@/ui/components/rewardHistoryRows'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/loadStudioSkin', () => ({ loadStudioSkin: vi.fn(async () => {}) }))

it('offers only owned bodies for the selected car and equips and restores a pinned Studio revision', () => {
  const id = studioSkinId('red:firebird', 'a'.repeat(64))
  const other = studioSkinId('blue:other', 'b'.repeat(64))
  registerStudioSkin(id, 'Firebird')
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, source: 'cloud' as const,
    studioSkins: { [id]: 'owned', [other]: 'owned' } as const }
  const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save: vi.fn(), outfit, paint: vi.fn() }, { notice: null, initialPaint: snapshot })
  const choice = () => requireFixture(modal.querySelector<HTMLButtonElement>('.garage-skin-choice'))
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')).click()
  expect(modal.querySelectorAll('.garage-skin-choice')).toHaveLength(1)
  expect(choice().textContent).toContain('Firebird')
  expect(loadStudioSkin).toHaveBeenCalledWith(id)
  expect(loadStudioSkin).not.toHaveBeenCalledWith(other)
  choice().click()
  expect(outfit).toHaveBeenLastCalledWith('red', id)
  refreshGarageModal(modal, { ...snapshot, studioSkins: { [id]: 'equipped' } }, null)
  expect(choice().getAttribute('aria-pressed')).toBe('true')
  choice().click()
  expect(outfit).toHaveBeenLastCalledWith('red', 'red:stock-vehicle')
  expect(collectibleHistoryRows(snapshot)).toContainEqual(expect.objectContaining({ id: `skin:${id}`, title: 'Firebird' }))
})

it('keeps bundled and Studio skins selectable on one car', () => {
  const id = studioSkinId('yellow:classic', 'c'.repeat(64))
  const snapshot = { ledger: newQuestLedger(0), error: null, vintageSkin: 'equipped' as const, studioSkins: { [id]: 'owned' } as const }
  const modal = createGarageModal(undefined, 'yellow', { close: vi.fn(), save: vi.fn(), outfit: vi.fn(), paint: vi.fn() }, { notice: null, initialPaint: snapshot })
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')).click()
  expect(modal.querySelectorAll('.garage-skin-choice')).toHaveLength(2)
  expect(modal.querySelector('.garage-skin-choice[aria-pressed="true"]')?.textContent).toContain('Vintage')
})

const preview = { id: studioSkinId('red:bird', 'd'.repeat(64)), label: 'Golden Bird' }
type GarageActions = Parameters<typeof createGarageModal>[2]

function previewGarage(actions: Partial<GarageActions>) {
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, source: 'cloud' as const }
  const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save: vi.fn(), outfit, paint: vi.fn(), ...actions }, { initialPaint: snapshot })
  const control = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
  const choice = () => requireFixture(modal.querySelector<HTMLButtonElement>('.garage-skin-choice'))
  control('garage-paint-tab').click()
  return { modal, choice, control, outfit }
}

it('previews the selected car without equipping or granting and cancels the selection on toggle or car change', async () => {
  const testDrive = vi.fn()
  const { modal, choice, control, outfit } = previewGarage({ previewCatalog: async () => [preview], testDrive })
  await Promise.resolve()
  expect(choice().textContent).toContain('Preview only')
  choice().click()
  expect(choice().getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelector('.garage-car-name')?.textContent).toBe('Golden Bird')
  control('garage-test-drive').click()
  expect(testDrive).toHaveBeenCalledWith('red', preview.id, expect.any(AbortSignal))
  choice().click()
  expect(modal.querySelector('[data-action="garage-test-drive"]')).toBeNull()
  choice().click()
  control('garage-car-green').click()
  expect(choice().textContent).toContain('Monster Truck')
  control('garage-car-red').click()
  expect(choice().getAttribute('aria-pressed')).toBe('false')
  expect(outfit).not.toHaveBeenCalled()
})

it('ignores a catalog response after cleanup and offers no preview without authorization', async () => {
  let cleanup = () => {}
  const previewCatalog = vi.fn(async (_signal: AbortSignal) => [preview])
  const { modal } = previewGarage({ previewCatalog, registerCleanup: callback => { cleanup = callback } })
  cleanup()
  await Promise.resolve()
  expect(previewCatalog.mock.calls[0]?.[0].aborted).toBe(true)
  expect(modal.querySelector('.garage-skin-choice')).toBeNull()
  const ordinary = previewGarage({})
  ordinary.control('garage-car-yellow').click()
  expect(ordinary.modal.querySelector('.garage-skin-choice')).toBeNull()
})

it('retries a failed preview list and omits Test Drive when unavailable', async () => {
  const previewCatalog = vi.fn(async () => [preview]).mockRejectedValueOnce(new Error('Offline'))
  const { modal, control, choice } = previewGarage({ previewCatalog })
  await vi.waitFor(() => expect(modal.textContent).toContain('Previews unavailable'))
  control('garage-retry-previews').click()
  await Promise.resolve()
  choice().click()
  expect(modal.querySelector('[data-action="garage-test-drive"]')).toBeNull()
})

it('shows a failed test drive inline without changing ownership', async () => {
  const { modal, control, choice, outfit } = previewGarage({ previewCatalog: async () => [preview], testDrive: async () => { throw new Error('Offline') } })
  await Promise.resolve()
  choice().click()
  control('garage-test-drive').click()
  await Promise.resolve()
  expect(modal.textContent).toContain('Test drive unavailable')
  expect(control('garage-test-drive').disabled).toBe(false)
  expect(outfit).not.toHaveBeenCalled()
})

it('can open previews before inventory loads and removes preview controls when the skin becomes owned', async () => {
  const modal = createGarageModal(undefined, 'red', {
    close: vi.fn(), save: vi.fn(), outfit: vi.fn(), previewCatalog: async () => [preview], testDrive: vi.fn(),
  })
  const tab = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]'))
  expect(tab.hidden).toBe(false)
  tab.click()
  await Promise.resolve()
  requireFixture(modal.querySelector<HTMLButtonElement>('.garage-skin-choice')).click()
  expect(modal.textContent).toContain('Selected · Preview only')
  refreshGarageModal(modal, { ledger: newQuestLedger(0), error: null, studioSkins: { [preview.id]: 'owned' } }, null)
  expect(modal.querySelector('[data-action="garage-test-drive"]')).toBeNull()
  expect(modal.querySelector('.garage-skin-choice')?.textContent).toContain('Equip')
  expect(modal.textContent).not.toContain('Preview only')
})

it('keeps Sleigh and Truck controls distinct, restoring stock only for the equipped Green body', () => {
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, monsterTruckSkin: 'owned' as const }
  const modal = createGarageModal(undefined, 'green', { close: vi.fn(), save: vi.fn(), outfit, paint: vi.fn() }, { initialPaint: snapshot })
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')).click()
  const sleigh = () => modal.querySelector<HTMLButtonElement>('[data-action="garage-skin-green:santas-sleigh"]')
  expect(sleigh()).toBeNull()
  refreshGarageModal(modal, { ...snapshot, sleighSkin: 'owned' }, null)
  expect(modal.querySelectorAll('.garage-skin-choice')).toHaveLength(2)
  requireFixture(sleigh()).click()
  expect(outfit).toHaveBeenLastCalledWith('green', 'green:santas-sleigh')
  refreshGarageModal(modal, { ...snapshot, sleighSkin: 'equipped' }, null)
  expect(requireFixture(sleigh()).getAttribute('aria-pressed')).toBe('true')
  requireFixture(sleigh()).click()
  expect(outfit).toHaveBeenLastCalledWith('green', 'green:stock-vehicle')
})
