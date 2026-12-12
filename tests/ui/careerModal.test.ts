// @vitest-environment jsdom
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { createCarPicker } from '@/ui/components/carPicker'
import type { MasteryOverview } from '@/application/progression/masteryRecommendations'
import { expect, it, vi } from 'vitest'
import { createCareerModal } from '@/ui/modals/careerModal'
import { createCareerShortcut } from '@/ui/components/careerShortcut'

const career = { owner: 'player', progress: { totalXp: 3500, mastery: {}, claimedLevels: [2] }, readOnly: false, error: null }
const actions = () => ({ close: vi.fn(), select: vi.fn(), claim: vi.fn() })

it('shows the home level, available reward count and one career navigation action', () => {
  const open = vi.fn()
  const shortcut = createCareerShortcut(career.progress, open)
  expect(shortcut.getAttribute('aria-label')).toBe('Career, level 3, 2 unclaimed rewards')
  expect(shortcut.querySelector('[role="progressbar"]')?.getAttribute('aria-valuemax')).toBe('4000')
  shortcut.click()
  expect(open).toHaveBeenCalledOnce()
})

it.each([
  { totalXp: 0, nextXp: 500, xp: 0, required: 500, level: 1 },
  { totalXp: 3585, nextXp: 7500, xp: 85, required: 4000, level: 4 },
  { totalXp: 7500, nextXp: 15500, xp: 0, required: 8000, level: 5 },
])('shows lifetime XP toward level $level while keeping the meter level-relative', ({ totalXp, nextXp, xp, required, level }) => {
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
  expect(modal.querySelector('.career-hero')?.textContent).toContain((required - xp).toLocaleString() + ' XP until your next reward')
  expect(modal.querySelector('.career-hero')?.textContent).toContain('LIFETIME XP')
  expect(modal.querySelector('[data-level="' + level + '"]')?.textContent).toContain(nextXp.toLocaleString() + ' lifetime XP')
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

it('preserves ghost availability alongside a winning-car star', () => {
  const picker = createCarPicker('blue', vi.fn(), { masteredCars: ['blue', 'red'], ghostSetups: [{ car: 'blue', laps: 2 }] })
  const blue = picker.querySelector('[data-car="blue"]')
  expect(blue?.querySelector('.setup-ghost-indicator')).not.toBeNull()
  expect(blue?.querySelector('.setup-mastery-indicator')).not.toBeNull()
  expect(blue?.getAttribute('aria-description')).toContain('Ghost available')
  expect(blue?.getAttribute('aria-description')).toContain('Won a race')
  expect(picker.querySelector('[data-car="yellow"] .setup-mastery-indicator')).toBeNull()
})
