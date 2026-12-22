// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { requireFixture } from '../fixtures/requireFixture'
import { awardOutfit } from '@/domain/progression/racerCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { newQuestLedger } from '@/domain/progression/quests'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { winterCardArtwork } from '@/presentation/winterArtwork'
import { createRacerCollectionModal, refreshRacerCollectionModal } from '@/ui/modals/racerCollectionModal'

describe('racer collection', () => {
  it('separates Cup receipts, season cards and other artwork across refresh and inspection', () => {
    const award = { week: PODIUM_CUP_START, car: 'red' as const, rank: 1, entrants: 100, revealed: true }
    const winter = winterCardOutfit('blue', 'Legendary')
    const snapshot = {
      ledger: newQuestLedger(0), error: null,
      ownedOutfits: [awardOutfit(award), winter, 'blue:s1-legendary'],
      racerCards: [award],
    }
    const outfit = vi.fn()
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit })
    const category = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="collection-category-${name}"]`)
    const winterTile = modal.querySelector<HTMLElement>(`[data-action="garage-reveal-seasonal-${winter}"]`)?.closest<HTMLElement>('.racer-collection-card')
    const cupTile = modal.querySelector<HTMLElement>(`[data-action="garage-inspect-${awardOutfit(award)}"]`)?.closest<HTMLElement>('.racer-collection-card')
    expect(category('cups')?.getAttribute('aria-pressed')).toBe('true')
    expect(cupTile?.hidden).toBe(false)
    expect(winterTile?.hidden).toBe(true)
    expect(category('other')?.hidden).toBe(false)
    category('season')?.click()
    expect(winterTile?.hidden).toBe(false)
    expect(cupTile?.hidden).toBe(true)
    modal.querySelector<HTMLButtonElement>(`[data-action="garage-reveal-seasonal-${winter}"]`)?.click()
    refreshRacerCollectionModal(modal, snapshot, null)
    modal.querySelector<HTMLButtonElement>('.modal-back')?.click()
    expect(category('season')?.getAttribute('aria-pressed')).toBe('true')
    category('other')?.click()
    expect(modal.querySelector<HTMLElement>(`[data-action="garage-reveal-seasonal-${winter}"]`)?.closest<HTMLElement>('.racer-collection-card')?.hidden).toBe(true)
    expect(modal.querySelector<HTMLElement>(`[data-action="garage-inspect-${awardOutfit(award)}"]`)?.closest<HTMLElement>('.racer-collection-card')?.hidden).toBe(true)
  })

  it('shows each empty category and defaults to season cards when no Cup receipts exist', () => {
    const winter = winterCardOutfit('green', 'Common')
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [winter] }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn() })
    const category = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="collection-category-${name}"]`)
    expect(category('season')?.getAttribute('aria-pressed')).toBe('true')
    category('cups')?.click()
    expect(modal.textContent).toContain('No Cup cards yet.')
    refreshRacerCollectionModal(modal, { ...snapshot, ownedOutfits: [] }, null)
    expect(category('cups')?.getAttribute('aria-pressed')).toBe('true')
    category('season')?.click()
    expect(modal.textContent).toContain('No season pass cards yet.')
  })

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

  it('groups results across cars, separates revisions, and equips the outfit owner', () => {
    const ref = { id: 'night-racer', revision: 'a'.repeat(64), label: 'Night Racer', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
    const first = { week: PODIUM_CUP_START, car: 'red' as const, rank: 1, entrants: 100, revealed: true, racerReward: ref }
    const second = { ...first, week: PODIUM_CUP_START + 7, car: 'green' as const }
    const newer = { ...first, week: PODIUM_CUP_START + 14, racerReward: { ...ref, revision: 'c'.repeat(64) } }
    const hidden = { ...first, week: PODIUM_CUP_START + 21, revealed: false, racerReward: { ...ref, revision: 'd'.repeat(64) } }
    const outfit = vi.fn()
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(first)], racerCards: [first, second, newer, hidden], equippedOutfits: { blue: awardOutfit(first) } }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit })
    expect(modal.querySelectorAll('.racer-collection-card')).toHaveLength(3)
    const featured = modal.querySelector<HTMLElement>('[data-equipped="true"]')
    expect(featured?.querySelector('img')?.getAttribute('src')).toContain('c'.repeat(64))
    expect(modal.querySelectorAll('[data-equipped="true"]')).toHaveLength(1)
    // Clear selection, then inspect and equip the award from the red Cup.
    refreshRacerCollectionModal(modal, { ...snapshot, equippedOutfits: {} }, null)
    modal.querySelector<HTMLButtonElement>(`[data-action="garage-inspect-night-racer:${'a'.repeat(64)}:Legendary"]`)?.click()
    modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.click()
    expect(outfit).toHaveBeenCalledWith('blue', awardOutfit(first), undefined)
  })

  it('browses only the sorted and filtered season cards with the shared viewer', () => {
    const award = { week: PODIUM_CUP_START, car: 'red' as const, rank: 1, entrants: 100, revealed: true }
    const blue = winterCardOutfit('blue', 'Common')
    const red = winterCardOutfit('red', 'Legendary')
    const yellow = winterCardOutfit('yellow', 'Common')
    const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(award), blue, red, yellow], racerCards: [award] }
    const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), outfit: vi.fn() })
    const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
    action('collection-category-season').click()
    action('collection-sort').click()
    action('collection-filter-Common').click()
    action(`garage-reveal-seasonal-${yellow}`).click()

    const viewer = requireFixture(modal.querySelector('.garage-card-viewer'))
    const reveal = requireFixture(viewer.querySelector<HTMLElement>('.racer-reveal[data-fullscreen="true"]'))
    const face = () => requireFixture(viewer.querySelector<HTMLElement>('.season-card-face'))
    const outfit = () => face().closest<HTMLElement>('[data-season-outfit]')?.dataset.seasonOutfit
    const count = () => viewer.querySelector('.garage-card-viewer-count')?.textContent
    expect(outfit()).toBe(yellow)
    expect(face().querySelector('img')?.getAttribute('src')).toBe(winterCardArtwork('yellow', 'Common'))
    expect(count()).toBe('1 / 2')
    expect(reveal.textContent).not.toContain('Back to collection')
    expect(reveal.querySelector('[data-action="racer-reveal-flip"]')).toBeNull()
    expect(action('racer-reveal-equip').textContent).toBe('Display at home')

    refreshRacerCollectionModal(modal, snapshot, null)
    expect(modal.querySelector('.garage-card-viewer')).toBe(viewer)
    const next = action('racer-card-next')
    expect(next.tagName).toBe('BUTTON')
    expect(next.getAttribute('aria-label')).toBe('Next card')
    expect(next.tabIndex).toBe(0)
    next.click()
    expect(outfit()).toBe(blue)
    expect(count()).toBe('2 / 2')
    expect(action('racer-card-previous').getAttribute('aria-label')).toBe('Previous card')
    action('racer-card-previous').click()
    expect(outfit()).toBe(yellow)
    requireFixture(modal.querySelector<HTMLButtonElement>('.modal-back')).click()
    expect(modal.querySelector('.garage-card-viewer')).toBeNull()
    expect(action('collection-category-season').getAttribute('aria-pressed')).toBe('true')
    expect(action('collection-filter-Common').getAttribute('aria-pressed')).toBe('true')
  })

  it('shows the recorded acquisition date and falls back only when a collected card has no date', async () => {
    const blue = winterCardOutfit('blue', 'Common')
    const yellow = winterCardOutfit('yellow', 'Common')
    const readHistory = vi.fn(async () => ({ races: [], cups: [], seasonCardDates: [
      { outfitId: yellow, at: Date.UTC(2027, 0, 3, 23) },
    ] }))
    const modal = createRacerCollectionModal(
      { ledger: newQuestLedger(0), error: null, ownedOutfits: [blue, yellow] },
      { close: vi.fn(), readHistory },
    )
    const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
    const date = () => modal.querySelector('.season-dates')?.textContent
    action(`garage-reveal-seasonal-${yellow}`).click()
    action('collection-flip').click()
    await vi.waitFor(() => expect(date()).toBe('Obtained on Jan 3, 2027'))
    expect(modal.querySelector('.season-back-title')?.textContent).toBe('Winter Legends')
    action('racer-card-next').click()
    action('collection-flip').click()
    await vi.waitFor(() => expect(date()).toBe('December 2026'))
    expect(readHistory).toHaveBeenCalledTimes(1)
  })

  it('keeps keyboard focus on the available arrow across refresh and navigation', () => {
    const { modal, action, snapshot, second } = collectionFixture()
    document.body.append(modal)
    try {
      action(`garage-inspect-${awardOutfit(second)}`)?.click()
      const next = requireFixture(action('racer-card-next'))
      next.focus()
      refreshRacerCollectionModal(modal, snapshot, null)
      expect(document.activeElement).toBe(next)
      next.click()
      expect(document.activeElement).toBe(action('racer-card-previous'))
    } finally {
      modal.remove()
    }
  })

  it('keeps short tilt gestures on the art and swipes from the season back', () => {
    const blue = winterCardOutfit('blue', 'Common')
    const yellow = winterCardOutfit('yellow', 'Legendary')
    const modal = createRacerCollectionModal(
      { ledger: newQuestLedger(0), error: null, ownedOutfits: [blue, yellow] },
      { close: vi.fn(), outfit: vi.fn() },
    )
    const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
    const pointer = (stage: HTMLElement, type: string, x: number, y: number, timeStamp = 0) => {
      const event = new MouseEvent(type, { bubbles: true, clientX: x, clientY: y, buttons: type === 'pointerup' ? 0 : 1 })
      Object.defineProperties(event, { timeStamp: { value: timeStamp }, isPrimary: { value: true }, pointerId: { value: 1 }, pointerType: { value: 'touch' } })
      stage.dispatchEvent(event)
    }
    action(`garage-reveal-seasonal-${yellow}`).click()
    const stage = requireFixture(modal.querySelector<HTMLElement>('.racer-reveal-stage'))
    const card = requireFixture(stage.querySelector<HTMLElement>('.racer-reveal-card'))
    vi.spyOn(stage, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 300, 500))
    expect(card.dataset.rarity).toBe('Legendary')
    expect(card.querySelector('.racer-reveal-foil')).not.toBeNull()
    pointer(stage, 'pointerdown', 150, 250)
    pointer(stage, 'pointermove', 170, 240)
    expect(card.dataset.inspecting).toBe('true')
    expect(parseFloat(card.style.getPropertyValue('--card-foil-x'))).toBeCloseTo(2.93)
    expect(parseFloat(card.style.getPropertyValue('--card-foil-y'))).toBeCloseTo(-.6)
    pointer(stage, 'pointerup', 170, 240)
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 170, clientY: 240 }))
    expect(card.hasAttribute('data-stats')).toBe(false)
    pointer(stage, 'pointerdown', 230, 250)
    pointer(stage, 'pointerup', 110, 250, 800)
    expect(modal.querySelector('.garage-card-viewer .season-card-face')?.closest('[data-season-outfit]')?.getAttribute('data-season-outfit')).toBe(yellow)
    pointer(stage, 'pointerdown', 150, 250)
    pointer(stage, 'pointerup', 150, 250)
    expect(card.hasAttribute('data-stats')).toBe(true)
    stage.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: 150, clientY: 250 }))
    expect(card.hasAttribute('data-stats')).toBe(true)
    expect(stage.querySelector('.reward-card-back')).toBeNull()
    expect(stage.querySelector('.season-card-back .season-milestone strong')?.textContent).toBe('Level 16')
    pointer(stage, 'pointerdown', 230, 250)
    pointer(stage, 'pointerup', 110, 250)
    expect(modal.querySelector('.garage-card-viewer .season-card-face')?.closest('[data-season-outfit]')?.getAttribute('data-season-outfit')).toBe(blue)
    expect(modal.querySelector('.season-card-face img')?.getAttribute('src')).toBe(winterCardArtwork('blue', 'Common'))
    expect(modal.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.rarity).toBe('Common')
  })

})
