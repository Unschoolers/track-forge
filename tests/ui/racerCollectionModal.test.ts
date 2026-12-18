// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { awardOutfit } from '@/domain/progression/racerCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { newQuestLedger } from '@/domain/progression/quests'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

describe('racer collection', () => {
  it('shows a single empty message without a featured strip', () => {
    const modal = createRacerCollectionModal({ ledger: newQuestLedger(0), error: null }, { close: vi.fn(), outfit: vi.fn() })
    expect(modal.querySelectorAll('.garage-equipped-avatar')).toHaveLength(0)
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.textContent).toContain('Cards and artwork you earn appear here.')
    expect(modal.querySelector('[data-action="garage-clear-avatar"]')).toBeNull()
  })

  it('lists owned artwork independently of the selected vehicle and removes the featured artwork', () => {
    const outfit = vi.fn()
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['red:s1-legendary'], equippedOutfits: { red: 'red:s1-legendary' } }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit })
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.textContent).not.toContain('Red racer collection')
    expect(modal.querySelector('[data-equipped="true"]')).not.toBeNull()
    const remove = modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')
    expect(remove?.querySelector('svg')).not.toBeNull()
    expect(remove?.getAttribute('aria-label')).toBe('Remove from home')
    remove?.click()
    expect(outfit).toHaveBeenCalledWith('red', 'red:default')
    refreshRacerCollectionModal(modal, { ...snapshot, readOnly: true }, null)
    expect(modal.querySelector<HTMLButtonElement>('[data-action="garage-clear-avatar"]')?.disabled).toBe(true)
  })
  it('filters and sorts owned rarities and retains the selection on refresh', () => {
    const week = PODIUM_CUP_START
    const first = { week, car: 'blue' as const, rank: 1, entrants: 100, revealed: true }
    const second = { week: week + 28, car: 'red' as const, rank: 50, entrants: 100, revealed: true }
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(first), awardOutfit(second)], racerCards: [first, second] }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn() })
    const filters = [...modal.querySelectorAll<HTMLButtonElement>('.collection-filter-option')]
    expect(filters[0]?.textContent).toBe('All')
    expect(filters.length).toBeGreaterThan(1)
    filters[1]?.click()
    modal.querySelector<HTMLButtonElement>('.collection-sort-button')?.click()
    refreshRacerCollectionModal(modal, snapshot, null)
    expect(modal.querySelector('.collection-filter-option[aria-pressed="true"]')?.textContent).toBe(filters[1]?.textContent)
    expect(modal.querySelector('.collection-sort-button')?.getAttribute('aria-pressed')).toBe('true')
    expect([...modal.querySelectorAll<HTMLElement>('.racer-collection-card')].filter(card => !card.hidden).every(card => card.dataset.rarity === filters[1]?.textContent)).toBe(true)
  })

  function collectionFixture() {
    const week = PODIUM_CUP_START
    const first = { week, car: 'blue' as const, rank: 1, entrants: 100, revealed: true }
    const second = { week: week + 28, car: 'red' as const, rank: 1, entrants: 100, revealed: true }
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(first), awardOutfit(second)], racerCards: [first, second] }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit: vi.fn() })
    const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    return { modal, action, snapshot, second }
  }

  it('tilts the artwork and stops inspection on the stats face', () => {
    const { modal, action, second } = collectionFixture()
    action(`garage-inspect-${awardOutfit(second)}`)?.click()
    expect(action('racer-reveal-flip')).toBeNull()
    const stage = modal.querySelector<HTMLElement>('.racer-reveal-stage')
    const card = stage?.querySelector<HTMLElement>('.racer-reveal-card')
    if (!stage || !card) throw new Error('Missing card stage')
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 500))
    const inspect = () => stage.dispatchEvent(new MouseEvent('pointermove', { buttons: 1, clientX: 225, clientY: 100 }))
    inspect()
    expect(card.style.getPropertyValue('--card-foil-x')).toBe('11%')
    expect(card.dataset.inspecting).toBe('true')
    stage.click()
    inspect()
    expect(card.dataset.inspecting).toBeUndefined()
    expect(stage.querySelector('.racer-reveal-back')?.getAttribute('aria-hidden')).toBe('false')
    expect(stage.querySelector('.stats-results')?.textContent).toContain('#1 / 100')
    expect(stage.querySelectorAll('.stats-results li')).toHaveLength(1)
    action('collection-flip')?.click()
    expect(stage.querySelector('.racer-reveal-front')?.getAttribute('aria-hidden')).toBe('false')
  })

  it('keeps the reveal open on refresh and labels controls when browsing cards', () => {
    const { modal, action, snapshot, second } = collectionFixture()
    expect(modal.querySelectorAll('.racer-collection')).toHaveLength(1)
    expect(modal.querySelectorAll('.racer-collection-card')).toHaveLength(2)
    const tile = modal.querySelector('.racer-collection-card')
    expect(tile?.querySelector('.racer-gallery-card-trigger .racer-collection-art')).not.toBeNull()
    expect(tile?.querySelectorAll('.racer-gallery-card-trigger')).toHaveLength(1)
    expect(tile?.querySelector('button')?.getAttribute('aria-label')).toContain('View')
    expect(modal.textContent).not.toMatch(/Blue racer collection|Red racer collection/)
    action(`garage-inspect-${awardOutfit(second)}`)?.click()
    expect(modal.querySelector('.collection-cup-history')).toBeNull()
    expect(modal.querySelector('.collection-card-scene .racer-reveal-title')?.textContent).toBe('Weekly Cup')
    expect(modal.querySelector('.collection-card-scene .racer-card-rank')?.textContent).toBe('World #1')
    expect(modal.querySelector('.racer-reveal-detail')?.textContent).not.toContain('World')
    expect(action('racer-reveal-equip')?.textContent).toBe('Display at home')
    refreshRacerCollectionModal(modal, snapshot, null)
    expect(modal.querySelector('.garage-card-viewer')).not.toBeNull()
    action('racer-card-next')?.click()
    expect(modal.querySelector('.garage-card-viewer-count')?.textContent).toBe('2 / 2')
    expect(action('racer-reveal-equip')?.textContent).toBe('Display at home')
    action('close-dialog')?.click()
    expect(modal.querySelector('.garage-card-viewer')).toBeNull()
  })

})
