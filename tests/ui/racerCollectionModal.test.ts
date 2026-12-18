// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { awardOutfit } from '@/domain/progression/racerCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { newQuestLedger } from '@/domain/progression/quests'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

describe('racer collection', () => {
  it('shows a single empty message and a disabled remove action when nothing is featured', () => {
    const modal = createRacerCollectionModal({ ledger: newQuestLedger(0), error: null }, { close: vi.fn(), outfit: vi.fn() })
    expect(modal.querySelectorAll('.garage-equipped-avatar')).toHaveLength(1)
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.textContent).toContain('Cards and artwork you earn appear here.')
    expect(modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')?.disabled).toBe(true)
  })

  it('lists owned artwork independently of the selected vehicle and removes the featured artwork', () => {
    const outfit = vi.fn()
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['red:s1-legendary'], equippedOutfits: { red: 'red:s1-legendary' } }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit })
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.textContent).not.toContain('Red racer collection')
    expect(modal.textContent).toContain('Displayed at home')
    const remove = modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')
    expect(remove?.textContent).toBe('Remove')
    expect(remove?.getAttribute('aria-label')).toBe('Remove from home')
    remove?.click()
    expect(outfit).toHaveBeenCalledWith('red', 'red:default')
    refreshRacerCollectionModal(modal, { ...snapshot, readOnly: true }, null)
    expect(modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')?.disabled).toBe(true)
  })
  it('keeps the reveal open on refresh and labels controls when browsing cards', () => {
    const week = PODIUM_CUP_START
    const first = { week, car: 'blue' as const, rank: 1, entrants: 100, revealed: true }
    const second = { week: week + 28, car: 'red' as const, rank: 1, entrants: 100, revealed: true }
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(first), awardOutfit(second)], racerCards: [first, second] }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit: vi.fn() })
    const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.querySelectorAll('.racer-collection-card')).toHaveLength(2)
    const tile = modal.querySelector('.racer-collection-card')
    expect(tile?.querySelector('.racer-gallery-card-trigger .racer-collection-art')).not.toBeNull()
    expect(tile?.querySelectorAll('button')).toHaveLength(1)
    expect(tile?.querySelector('button')?.getAttribute('aria-label')).toContain('View')
    expect(modal.textContent).not.toMatch(/Blue racer collection|Red racer collection/)
    action(`garage-inspect-${awardOutfit(second)}`)?.click()
    expect(modal.querySelector('.racer-reveal-title')?.textContent).toBe('Racer')
    expect(action('racer-reveal-equip')?.textContent).toBe('Display at home')
    refreshRacerCollectionModal(modal, snapshot, null)
    expect(modal.querySelector('.garage-card-viewer')).not.toBeNull()
    action('racer-card-next')?.click()
    expect(action('racer-reveal-equip')?.textContent).toBe('Display at home')
  })

})
