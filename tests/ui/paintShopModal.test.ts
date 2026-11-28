// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { newQuestLedger } from '@/domain/progression/quests'
import { createPaintShopModal } from '@/ui/modals/paintShopModal'

it('shows per-car purchases and disables choices the player cannot afford', () => {
  const ledger = newQuestLedger(Date.UTC(2026, 10, 23))
  const select = vi.fn()
  const poor = createPaintShopModal({ ledger, error: null }, select, vi.fn())
  expect(poor.querySelector<HTMLButtonElement>('[data-action="paint-blue-violet"]')?.disabled).toBe(true)
  const rich = createPaintShopModal({ ledger: { ...ledger, balance: 10 }, error: null }, select, vi.fn())
  const buy = rich.querySelector<HTMLButtonElement>('[data-action="paint-blue-violet"]')
  expect(buy?.textContent).toContain('10 cans')
  buy?.click()
  expect(select).toHaveBeenCalledWith('blue', 'violet')
})
