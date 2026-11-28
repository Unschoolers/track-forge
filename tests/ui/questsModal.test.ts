// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { advanceQuests, newQuestLedger } from '@/domain/progression/quests'
import { createQuestsModal } from '@/ui/modals/questsModal'

it('shows the balance, both periods, progress and the completion bonuses', () => {
  const now = Date.UTC(2026, 10, 23)
  const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'new-track' })
  const close = vi.fn()
  const modal = createQuestsModal({ ledger, error: null }, close)
  expect(modal.textContent).toContain('2 spray paint cans')
  expect(modal.querySelectorAll('progress')).toHaveLength(10)
  expect(modal.textContent).toContain('Completion bonus · 1/5 · +2 cans')
  expect(modal.textContent).toContain('Completion bonus · 0/5 · +2 cans')
  modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
  expect(close).toHaveBeenCalledOnce()
})
