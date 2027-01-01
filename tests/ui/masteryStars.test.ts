// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createDriftMapMastery, createMapMastery, createMasteryStrip, MasteryResultPresenter } from '@/ui/components/masteryStars'
import { emptyTrackMastery } from '@/domain/progression/driverXp'
import type { CareerRunStatus } from '@/application/progression/driverRaceTransport'

const confirmed: CareerRunStatus = { kind: 'confirmed', receipt: { raceId: 'race', newStars: 3, xp: 865, totalXp: 865 } }
function modal() {
  const root = document.createElement('div')
  root.innerHTML = '<div class="modal-body"><section class="results-celebration"></section></div>'
  document.body.append(root)
  return root
}

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('shows each actual mastery objective independently, including chassis progress', () => {
  const panel = createMapMastery({ winningCars: ['blue', 'red'], hardWin: false, cleanFinish: true, beatPersonalGhost: false }, false)
  expect(panel.querySelectorAll('.mastery-star-slot')).toHaveLength(5)
  expect(panel.querySelectorAll('[data-earned="true"]')).toHaveLength(2)
  expect(panel.textContent).toContain('2/4 cars')
  expect(panel.textContent).toContain('Next challenge: Win on Hard')
  expect(createMapMastery(emptyTrackMastery(), true).textContent).toContain('Online account required')
  expect(createMasteryStrip(3).getAttribute('aria-label')).toBe('3 of five mastery stars')
})

it('keeps Cup credit without inventing Solo finishes and targets the selected car', () => {
  const panel = createDriftMapMastery({ stars: 3, bestScore: 600 }, false, 'blue')
  expect(panel.querySelectorAll('.mastery-star-slot')).toHaveLength(5)
  expect(panel.querySelectorAll('[data-earned="true"]')).toHaveLength(0)
  expect(panel.textContent).toContain('TRACK MASTERY · 3/5')
  expect(panel.textContent).toContain('Solo 0/5 · Finish with points in the sport coupe')
  expect(panel.textContent).not.toContain('Win a race')
  expect(createDriftMapMastery(undefined, true, 'blue').textContent).toContain('Online account required')
})

it('only celebrates a confirmed receipt, after the placement hero', () => {
  const presenter = new MasteryResultPresenter()
  const pending = modal()
  presenter.append(pending, { kind: 'pending' }, undefined, vi.fn())
  expect(pending.querySelector('.mastery-result')).toBeNull()
  expect(pending.textContent).toContain('Confirming Career XP')
  const result = modal()
  presenter.append(result, confirmed, undefined, vi.fn())
  const hero = result.querySelector('.results-celebration')
  expect(hero?.nextElementSibling?.classList.contains('mastery-result')).toBe(true)
  expect(result.querySelectorAll('[data-new="true"]')).toHaveLength(3)
  expect(result.textContent).toContain('+865 XP')
})

it('resumes an interrupted reveal without repeating cues and respects skip', () => {
  let now = 1000
  vi.spyOn(Date, 'now').mockImplementation(() => now)
  const presenter = new MasteryResultPresenter()
  const cue = vi.fn()
  const first = modal()
  presenter.append(first, confirmed, undefined, cue)
  first.querySelector('.mastery-star-glyph')?.dispatchEvent(new Event('animationstart'))
  expect(cue).toHaveBeenCalledTimes(1)
  first.remove()
  now += 250
  const refreshed = modal()
  presenter.append(refreshed, confirmed, undefined, cue)
  refreshed.querySelector('.mastery-star-glyph')?.dispatchEvent(new Event('animationstart'))
  expect(cue).toHaveBeenCalledTimes(1)
  refreshed.querySelector<HTMLButtonElement>('[data-action="skip-mastery-animation"]')?.click()
  expect(refreshed.querySelector('.mastery-animating')).toBeNull()
  const reopened = modal()
  presenter.append(reopened, confirmed, undefined, cue)
  expect(reopened.querySelector('[data-action="skip-mastery-animation"]')).toBeNull()
  expect(reopened.querySelectorAll('[data-new="true"]')).toHaveLength(3)
})

it('shows the confirmed result immediately in reduced motion', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  const root = modal()
  new MasteryResultPresenter().append(root, confirmed, undefined, vi.fn())
  expect(root.querySelector('.mastery-animating')).toBeNull()
  expect(root.querySelectorAll('[data-new="true"]')).toHaveLength(3)
})

it('shows the confirmed total alongside new stars without relabeling the individual unlocks', () => {
  const root = modal()
  new MasteryResultPresenter().append(root, confirmed,
    { winningCars: ['blue'], hardWin: true, cleanFinish: true, beatPersonalGhost: true }, vi.fn())
  expect(root.querySelectorAll('[data-new="true"]')).toHaveLength(3)
  expect(root.querySelector('.mastery-star-compact')?.getAttribute('aria-label')).toBe('4 of five mastery stars')
  expect(root.textContent).toContain('4/5 mastered')
})

it('does not invent a mastery total before a matching account refresh', () => {
  const root = modal()
  new MasteryResultPresenter().append(root, { kind: 'confirmed', receipt: { ...confirmed.receipt, newStars: 0, xp: 25 } }, undefined, vi.fn())
  expect(root.querySelector('.mastery-result-heading')?.textContent).toBe('CAREER XP')
  expect(root.querySelector('.mastery-star-strip')).toBeNull()
})

it('displays individual Drift goals and adapts the skill label to the scored course', () => {
  const mastery = { stars: 2, bestScore: 360, soloBests: { blue: 360, yellow: 150 }, clean: true } as const
  const normal = createDriftMapMastery(mastery, false, 'blue', 'combo')
  expect([...normal.querySelectorAll<HTMLElement>('.mastery-star-slot')].map(slot => slot.dataset.earned))
    .toEqual(['true', 'false', 'true', 'false', 'false'])
  expect(normal.textContent).toContain('Bank a 2× combo')
  expect(normal.textContent).toContain('2/4')
  const short = createDriftMapMastery(mastery, false, 'blue', 'finish')
  expect(short.textContent).toContain('Drift across the finish line')
  expect(short.textContent).not.toContain('2×')
  const allCars = { ...mastery, stars: 3, soloBests: { ...mastery.soloBests, green: 10, red: 15 } }
  expect(createDriftMapMastery(allCars, false, 'blue', 'finish').textContent).toContain('4/4')
})
