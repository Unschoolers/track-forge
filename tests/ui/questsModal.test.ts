// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
import { createQuestsModal } from '@/ui/modals/questsModal'

it('shows progress and only makes completed unclaimed spray cans redeemable', () => {
  const now = Date.UTC(2026, 10, 23)
  const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'new-track' })
  const close = vi.fn(), claim = vi.fn()
  const modal = createQuestsModal({ ledger, error: null }, close, claim)
  expect(modal.textContent).toContain('0 spray paint cans')
  expect(modal.querySelectorAll('progress')).toHaveLength(10)
  expect(modal.querySelectorAll('button[data-reward-state="ready"]')).toHaveLength(1)
  expect(modal.querySelector('[data-action="claim-weekly-build"]')).toBeNull()
  modal.querySelector<HTMLButtonElement>('[data-action="claim-daily-build"]')?.click()
  expect(claim).toHaveBeenCalledWith({ period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const redeemed = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const updated = createQuestsModal({ ledger: redeemed, error: null }, close, claim)
  expect(updated.textContent).toContain('2 spray paint cans')
  expect(updated.querySelector('[data-action="claim-daily-build"]')).toBeNull()
  expect(updated.querySelector('[data-reward-state="redeemed"]')).not.toBeNull()
  updated.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
  expect(close).toHaveBeenCalledOnce()
})

it('switches periods and surfaces weekly ready rewards without losing the wallet', () => {
  const now = Date.UTC(2026, 10, 23)
  let ledger = newQuestLedger(now)
  for (const trackId of ['a', 'b', 'c']) ledger = advanceQuests(ledger, now, { kind: 'build', trackId })
  ledger = claimQuestReward(ledger, now, { period: 'daily', periodId: ledger.daily.id, reward: 'build' })
  const modal = createQuestsModal({ ledger, error: null }, vi.fn(), vi.fn())
  const daily = modal.querySelector<HTMLButtonElement>('[data-action="quest-period-daily"]')
  const weekly = modal.querySelector<HTMLButtonElement>('[data-action="quest-period-weekly"]')
  expect(weekly?.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelector('.quest-wallet-balance')?.textContent).toBe('2')
  expect(modal.querySelector('.quest-ready-amount')?.textContent).toBe('+5')
  daily?.click()
  expect(daily?.getAttribute('aria-pressed')).toBe('true')
  expect(modal.querySelectorAll('.quest-period:not([hidden])')).toHaveLength(1)
  expect(modal.querySelector('.quest-period:not([hidden])')?.textContent).toContain('Daily quests')
})
