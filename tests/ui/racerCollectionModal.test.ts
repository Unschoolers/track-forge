// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { newQuestLedger } from '@/domain/progression/quests'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

describe('racer collection', () => {
  it('lists owned artwork independently of the selected vehicle and removes the featured artwork', () => {
    const outfit = vi.fn()
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['red:s1-legendary'], equippedOutfits: { red: 'red:s1-legendary' } }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit })
    expect(modal.textContent).toContain('Red racer collection')
    expect(modal.textContent).toContain('Displayed at home')
    modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')?.click()
    expect(outfit).toHaveBeenCalledWith('red', 'red:default')
    refreshRacerCollectionModal(modal, { ...snapshot, readOnly: true }, null)
    expect(modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')?.disabled).toBe(true)
  })
})
