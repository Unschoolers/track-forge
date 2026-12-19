// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { loadStudioSkin } from '@/application/progression/loadStudioSkin'
import { registerStudioSkin, studioSkinId } from '@/domain/progression/vehicleSkins'
import { newQuestLedger } from '@/domain/progression/quests'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { collectibleHistoryRows } from '@/ui/components/rewardHistoryRows'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/application/progression/loadStudioSkin', () => ({ loadStudioSkin: vi.fn(async () => {}) }))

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
