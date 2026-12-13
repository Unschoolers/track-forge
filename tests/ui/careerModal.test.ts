import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import type { AppSnapshot } from '@/application/appState'
import { CareerPresenter } from '@/ui/careerPresenter'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { createCarPicker } from '@/ui/components/carPicker'
import type { MasteryOverview } from '@/application/progression/masteryRecommendations'
import { expect, it, vi } from 'vitest'
import { createCareerModal } from '@/ui/modals/careerModal'
import { createCareerShortcut } from '@/ui/components/careerShortcut'

const career = { owner: 'player', progress: { totalXp: 3300, mastery: {}, claimedLevels: [2] }, readOnly: false, error: null }
const actions = () => ({ close: vi.fn(), select: vi.fn(), claim: vi.fn() })

it('shows the home level, available reward count and one career navigation action', () => {
  const open = vi.fn()
  const shortcut = createCareerShortcut(career.progress, open)
  expect(shortcut.getAttribute('aria-label')).toBe('Career, level 3, 2 unclaimed rewards')
  expect(shortcut.querySelector('[role="progressbar"]')?.getAttribute('aria-valuemax')).toBe('1300')
  shortcut.click()
  expect(open).toHaveBeenCalledOnce()
})

it.each([
  { totalXp: 0, nextXp: 1000, xp: 0, required: 1000, level: 1 },
  { totalXp: 3470, nextXp: 4600, xp: 170, required: 1300, level: 4 },
  { totalXp: 4600, nextXp: 6000, xp: 0, required: 1400, level: 5 },
])('shows lifetime XP toward level $level while keeping the meter level-relative', ({ totalXp, nextXp, xp, required }) => {
  const progress = { totalXp, mastery: {}, claimedLevels: [] }
  const modal = createCareerModal({ ...career, progress }, undefined, 'rewards', actions())
  const shortcut = createCareerShortcut(progress, vi.fn())
  const label = totalXp.toLocaleString() + ' / ' + nextXp.toLocaleString() + ' XP'
  for (const view of [modal, shortcut]) {
    expect(view.querySelector('.career-xp-copy')?.textContent).toBe(label)
    const meter = view.querySelector('[role="progressbar"]')
    expect(meter?.getAttribute('aria-valuenow')).toBe(String(xp))
    expect(meter?.getAttribute('aria-valuemax')).toBe(String(required))
  }
  expect(modal.querySelector('.career-hero')?.textContent).toContain((required - xp).toLocaleString() + ' XP until your next level')
  expect(modal.querySelector('.career-hero')?.textContent).toContain('LIFETIME XP')
  expect(modal.querySelector('.career-xp-copy')?.textContent).toContain(nextXp.toLocaleString() + ' XP')
})

it('allows claiming each earned level individually, never locked or claimed nodes', () => {
  const handlers = actions()
  const modal = createCareerModal(career, undefined, 'rewards', handlers)
  const node = (level: number) => modal.querySelector('[data-level="' + level + '"]')
  expect(node(2)?.getAttribute('data-reward-state')).toBe('claimed')
  expect(node(2)?.querySelector('button')).toBeNull()
  expect(node(4)?.getAttribute('data-reward-state')).toBe('locked')
  expect(node(4)?.querySelector('button')).toBeNull()
  expect(node(3)?.textContent).toContain('×15')
  node(3)?.querySelector('button')?.click()
  expect(handlers.claim).toHaveBeenCalledWith(3)
  modal.querySelector<HTMLButtonElement>('[data-action="career-tab-mastery"]')?.click()
  expect(handlers.select).toHaveBeenCalledWith('mastery')
  modal.querySelector<HTMLButtonElement>('[data-action="career-more-levels"]')?.click()
  expect(node(9)).not.toBeNull()
})

it('features the first unclaimed milestone and keeps its earlier rewards reachable', () => {
  const handlers = actions()
  const progress = { totalXp: 15500, mastery: {}, claimedLevels: [1, 2, 3, 4] }
  const modal = createCareerModal({ ...career, progress }, undefined, 'rewards', handlers)
  const featured = modal.querySelector('.career-node[data-featured="true"]')
  expect(featured?.getAttribute('data-level')).toBe('5')
  expect(featured?.textContent).toContain('Next unclaimed reward')
  expect(featured?.textContent).toContain('×25')
  expect(modal.querySelectorAll('[data-action="claim-driver-level-5"]')).toHaveLength(1)
  expect(featured?.textContent).toContain('6,000 lifetime XP')
  featured?.querySelector<HTMLButtonElement>('[data-action="claim-driver-level-5"]')?.click()
  expect(handlers.claim).toHaveBeenCalledWith(5)
  expect(modal.querySelector('[data-level="4"]')?.textContent).toContain('Claimed')
})

it('labels the sample lifetime XP and makes the next 25 can milestone clear', () => {
  const progress = { totalXp: 8020, mastery: {}, claimedLevels: Array.from({ length: 10 }, (_, i) => i + 1) }
  const modal = createCareerModal({ ...career, progress }, undefined, 'rewards', actions())
  expect(modal.querySelector('.career-xp-copy')?.textContent).toBe('8,020 / 9,100 XP')
  expect(modal.querySelector('.career-hero')?.textContent).toContain('LIFETIME XP')
  const featured = modal.querySelector('.career-node[data-featured="true"]')
  expect(featured?.getAttribute('data-level')).toBe('11')
  expect(featured?.textContent).toContain('Next unclaimed reward')
  expect(featured?.textContent).toContain('×25')
  expect(modal.querySelector('.career-node[data-featured="true"] .career-node-status')?.textContent).toBe('Locked')
  expect(modal.querySelector('[data-level="10"]')?.getAttribute('data-reward-state')).toBe('claimed')
  expect(modal.querySelector('[data-level="10"] button')).toBeNull()
  expect(modal.querySelector('[data-level="10"] .career-node-status')?.textContent).toBe('✓ Claimed')
  expect(modal.querySelector('[data-level="10"] .career-reward-info')?.textContent).toContain('Previously claimed')
})

it.each([
  { totalXp: 0, claimedLevels: [], featured: 1, initialCount: 5 },
  { totalXp: 8020, claimedLevels: Array.from({ length: 10 }, (_, i) => i + 1), featured: 11, initialCount: 11 },
  { totalXp: 16500, claimedLevels: Array.from({ length: 10 }, (_, i) => i + 1), featured: 11, initialCount: 16 },
  { totalXp: 172500, claimedLevels: Array.from({ length: 50 }, (_, i) => i + 1), featured: 50, initialCount: 50 },
])('keeps every milestone consecutive and unique at $totalXp XP', ({ totalXp, claimedLevels, featured, initialCount }) => {
  const modal = createCareerModal({ ...career, progress: { totalXp, claimedLevels, mastery: {} } }, undefined, 'rewards', actions())
  const levels = () => Array.from(modal.querySelectorAll<HTMLElement>('.career-reward-path [data-level]'), node => Number(node.dataset.level))
  const expected = (count: number) => Array.from({ length: count }, (_, i) => i + 1)
  expect(levels()).toEqual(expected(initialCount))
  const highlighted = modal.querySelectorAll<HTMLElement>('.career-node[data-featured="true"]')
  expect(Array.from(highlighted, node => Number(node.dataset.level))).toEqual([featured])
  const more = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="career-more-levels"]'))
  if (initialCount < 50) more.click()
  expect(levels()).toEqual(expected(Math.min(50, initialCount + 5)))
  expect(more.hidden).toBe(initialCount === 50)
})

it('still shows the next checkpoint when every reward was claimed before the rebalance', () => {
  const progress = { totalXp: 80000, mastery: {}, claimedLevels: Array.from({ length: 50 }, (_, i) => i + 1), legacyReactionLevel: 50 }
  const modal = createCareerModal({ ...career, progress }, undefined, 'rewards', actions())
  expect(modal.querySelector('.career-node[data-featured="true"]')?.getAttribute('data-level')).toBe('32')
  expect(modal.querySelector('.career-node[data-featured="true"]')?.textContent).toContain('Next checkpoint')
  expect(modal.querySelector('.career-hero')?.textContent).not.toContain('Maximum level reached')
  expect(modal.querySelectorAll('[data-action^="claim-driver-level-"]')).toHaveLength(0)
})

it('displays earned rewards read-only when the account cannot claim', () => {
  const handlers = actions()
  const modal = createCareerModal({ ...career, readOnly: true }, undefined, 'rewards', handlers)
  const button = modal.querySelector<HTMLButtonElement>('[data-action="claim-driver-level-1"]')
  expect(button?.disabled).toBe(true)
  button?.click()
  expect(handlers.claim).not.toHaveBeenCalled()
})

it('renders a compact completion meter and opens a suggested race with per-car stars', () => {
  const track = createStarterTrack(asTrackId('playroom'), 1)
  const overview: MasteryOverview = { mastered: 20, total: 54, recommendations: [{
    track, stars: 4, winningCars: ['blue', 'red', 'green'], goal: 'Win with Yellow', action: 'Race Yellow', bonus: 750,
    setup: { car: 'yellow', difficulty: 'normal', raceMode: 'normal', raceLaps: 2 },
  }] }
  const race = vi.fn()
  const modal = createCareerModal(career, overview, 'mastery', { ...actions(), race })
  expect(modal.textContent).toContain('20 / 54 tracks mastered')
  expect(modal.querySelector('.career-mastery-circuit svg')).not.toBeNull()
  expect(modal.textContent).toContain('Win with Yellow')
  expect(modal.querySelectorAll('[data-action="race-mastery-challenge"]')).toHaveLength(1)
  expect(modal.querySelector('.career-hero')).toBeNull()
  expect(modal.querySelectorAll('.career-mastery-car[data-mastered="true"]')).toHaveLength(3)
  expect(modal.querySelectorAll('.setup-mastery-indicator')).toHaveLength(3)
  modal.querySelector<HTMLButtonElement>('[data-action="race-mastery-challenge"]')?.click()
  expect(race).toHaveBeenCalledWith(track.id)
})

it('keeps the recommended mastery race prominent and tucks later objectives away', () => {
  const track = createStarterTrack(asTrackId('playroom'), 1)
  const other = createStarterTrack(asTrackId('chapo'), 1)
  const overview: MasteryOverview = { mastered: 2, total: 36, recommendations: [
    { track, stars: 4, winningCars: ['blue', 'red', 'green'], goal: 'Win with Yellow', action: 'Race Yellow', bonus: 750, setup: { car: 'yellow', difficulty: 'normal', raceMode: 'normal', raceLaps: 2 } },
    { track: other, stars: 3, winningCars: ['blue', 'red'], goal: 'Win with Green', action: 'Race Green', bonus: 250, setup: { car: 'green', difficulty: 'normal', raceMode: 'normal', raceLaps: 2 } },
  ] }
  const modal = createCareerModal(career, overview, 'mastery', actions())
  expect(modal.querySelector('.career-mastery-track[data-next-challenge="true"] h4')?.textContent).toBe('Starter Circuit')
  expect(modal.querySelectorAll('.career-mastery-track')).toHaveLength(2)
  expect(modal.querySelector('.career-mastery-more')?.hasAttribute('open')).toBe(false)
})

it('preserves ghost availability alongside a winning-car star', () => {
  const picker = createCarPicker('blue', vi.fn(), { masteredCars: ['blue', 'red'], ghostSetups: [{ car: 'blue', laps: 2 }] })
  const blue = picker.querySelector('[data-car="blue"]')
  expect(blue?.querySelector('.setup-ghost-indicator')).not.toBeNull()
  expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
  expect(blue?.getAttribute('aria-description')).toContain('Ghost available')
  expect(blue?.getAttribute('aria-description')).toContain('Won a race')
  expect(picker.querySelector('[data-car="yellow"] .setup-mastery-indicator')).toBeNull()
})

it.each([{ claimedLevels: [2] }, { claimedLevels: [1, 2, 3] }])('opens at the featured reward only on entry (%j)', ({ claimedLevels }) => {
  const modal = createCareerModal({ ...career, progress: { ...career.progress, claimedLevels } }, undefined, 'rewards', actions())
  const featured = requireFixture(modal.querySelector<HTMLElement>('.career-node[data-featured="true"]'))
  featured.scrollIntoView = vi.fn()
  const presenter = new CareerPresenter()
  const state = { overlay: { type: 'career', owner: career.owner, tab: 'rewards' } } as AppSnapshot
  presenter.attach(modal, state, 'none', undefined)
  expect(featured.scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' })
  presenter.attach(modal, state, 'career', undefined)
  expect(featured.scrollIntoView).toHaveBeenCalledOnce()
})

it('shows completed Career without offering level 51', () => {
  const progress = { totalXp: 172500, mastery: {}, claimedLevels: Array.from({ length: 50 }, (_, i) => i + 1) }
  const modal = createCareerModal({ ...career, progress }, undefined, 'rewards', actions())
  expect(modal.querySelector('.career-hero')?.textContent).toContain('Maximum level reached')
  expect(modal.querySelector('.career-node[data-featured="true"]')?.textContent).toContain('Career complete')
  expect(modal.querySelector('[data-action="claim-driver-level-51"]')).toBeNull()
  expect(modal.querySelector('[data-level="51"]')).toBeNull()
  expect(modal.querySelector('.career-node[data-featured="true"] .career-node-status')?.textContent).toContain('Claimed')
  expect(createCareerShortcut(progress, vi.fn()).textContent).toContain('172,500 XP · Max level')
})
