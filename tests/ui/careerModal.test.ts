// @vitest-environment jsdom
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

it('allows claiming each earned level individually, never locked or claimed nodes', () => {
  const handlers = actions()
  const modal = createCareerModal(career, [], 'rewards', handlers)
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
  const modal = createCareerModal({ ...career, readOnly: true }, [], 'rewards', handlers)
  const button = modal.querySelector<HTMLButtonElement>('[data-action="claim-driver-level-1"]')
  expect(button?.disabled).toBe(true)
  button?.click()
  expect(handlers.claim).not.toHaveBeenCalled()
})
