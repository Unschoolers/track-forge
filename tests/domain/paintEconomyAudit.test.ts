import { expect, it } from 'vitest'
import { createPaintInventory } from '@/domain/progression/carPaint'
import { auditPaintWallet, summarizePaintEconomy, paintEconomyIssues } from '@/domain/progression/paintEconomyAudit'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'
import { periodIds } from '@/domain/progression/quests'

const now = Date.UTC(2026, 10, 30)
const tx = (sequence: number, type: PaintTransaction['type'], sourceId: string, delta: PaintTransaction['delta'], timestamp = now): PaintTransaction => ({
  id: `paint:${sourceId}`, kind: 'paint-transaction', schemaVersion: 1, economyVersion: 1, sequence, type, sourceId, delta, timestamp,
})
const opening = tx(1, 'opening-balance', 'opening', { violet: 30 })
const daily = tx(2, 'quest-reward', `quest:daily:${periodIds(now).daily}:win`, { cyan: 10 })
const weekly = tx(3, 'quest-reward', `quest:weekly:${periodIds(now).weekly}:win`, { cyan: 24, silver: 1 })
const unlock = tx(4, 'paint-purchase', 'unlock:blue:violet', { violet: -30 }, now + 1000)

it('measures expected drops by featured car and does not count openings as earnings', () => {
  const stats = summarizePaintEconomy([opening, daily, weekly, unlock])
  expect(stats).toMatchObject({ openings: 1, claims: 2, unlocks: 1, dailyClaims: 1, weeklyClaims: 1,
    earned: { cyan: 34, silver: 1, violet: 0 }, spent: { violet: 30 }, issues: {} })
  expect(stats.expected400.silver).toBe(10 * 3 + 25 * 3 * 4)
  expect(stats.expected400.gold).toBe(10)
  expect(Object.values(stats.expected400).reduce((a, b) => a + b, 0)).toBe(35 * 400)
})

it('reconciles exact balances, sequence and average unlock age', () => {
  const balance = { ...createPaintInventory(), cyan: 34, silver: 1 }
  const audit = auditPaintWallet(balance, 4, [unlock, weekly, daily, opening])
  expect(audit).toMatchObject({ complete: true, matches: true, scanned: 4, sequenceErrors: 0, negativeHistoricalBalances: 0,
    mismatchedColors: [], meanUnlockAgeMs: 1000, reconstructed: balance })
})

it('detects balance drift, impossible weekly drops, bad purchase amount and missing entries', () => {
  expect(paintEconomyIssues({ ...weekly, delta: { gold: 25 } })).toContain('weekly-color')
  expect(paintEconomyIssues({ ...daily, delta: { cyan: 11 } })).toContain('quest-amount')
  expect(paintEconomyIssues({ ...unlock, delta: { violet: -29 } })).toContain('purchase-amount')
  const balance = { ...createPaintInventory(), cyan: 35, silver: 1 }
  const drift = auditPaintWallet(balance, 4, [unlock, weekly, daily, opening])
  expect(drift.matches).toBe(false)
  expect(drift.mismatchedColors).toEqual(['cyan'])
  expect(drift.reconstructed?.cyan).toBe(34)
  expect(auditPaintWallet(balance, 4, [unlock, daily, opening]).sequenceErrors).toBeGreaterThan(0)
  expect(auditPaintWallet(balance, 4, [unlock, weekly]).complete).toBe(false)
})

it('does not report a reconciled wallet when a purchase exceeds its historical balance', () => {
  const prior = tx(1, 'opening-balance', 'opening', {})
  const debit = tx(2, 'paint-purchase', 'unlock:blue:violet', { violet: -30 })
  const grant = tx(3, 'quest-reward', `quest:daily:${periodIds(now).daily}:win`, { violet: 10 })
  const audit = auditPaintWallet(createPaintInventory(), 3, [grant, debit, prior])
  expect(audit.matches).toBe(false)
  expect(audit.negativeHistoricalBalances).toBeGreaterThan(0)
})

it('audits bounded admin paint gifts without treating them as quest drops', () => {
  const gift = tx(2, 'inbox-gift', 'admin-gift:0123456789abcdef0123456789abcdef', { cyan: 2, silver: 1 })
  expect(paintEconomyIssues(gift)).toEqual([])
  expect(summarizePaintEconomy([gift]).claims).toBe(0)
  expect(paintEconomyIssues({ ...gift, sourceId: 'admin-gift:invalid' })).toContain('gift-source')
  expect(paintEconomyIssues({ ...gift, delta: { cyan: 101 } })).toContain('gift-amount')
})
