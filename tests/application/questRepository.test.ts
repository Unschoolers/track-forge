import { PAINT_IDS } from '@/domain/progression/carPaint'
import { expect, it } from 'vitest'
import { BrowserQuestRepository } from '@/infrastructure/storage/questRepository'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'

it('preserves the v1 wallet and paint ownership without paying old rewards again', () => {
  const now = Date.UTC(2026, 10, 23)
  const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'old' })
  let raw = JSON.stringify({ ...ledger, version: 1, balance: 2, paintGarage: { blue: { owned: ['violet'], equipped: 'violet' } },
    daily: { id: ledger.daily.id, counts: ledger.daily.counts, builtTracks: ledger.daily.builtTracks },
    weekly: { id: ledger.weekly.id, counts: ledger.weekly.counts, builtTracks: ledger.weekly.builtTracks } })
  const repo = new BrowserQuestRepository({ get: () => raw, set: (_key, value) => { raw = value; return true }, remove: () => true })
  const migrated = repo.load()
  if (!migrated) throw Error('Missing migrated ledger')
  expect(migrated.version).toBe(3)
  expect(migrated.balance).toBe(160)
  expect(PAINT_IDS.every(color => migrated.inventory[color] === 10)).toBe(true)
  expect(migrated.paintGarage?.blue?.equipped).toBe('violet')
  expect(migrated.daily.claimed).toEqual(['build'])
  expect(claimQuestReward(migrated, now, { period: 'daily', periodId: migrated.daily.id, reward: 'build' })).toBe(migrated)
  expect(JSON.parse(raw).version).toBe(3)
  expect(repo.load()).toEqual(migrated)
  raw = JSON.stringify({ ...migrated, version: 2, balance: 0 })
  expect(repo.load()?.balance).toBe(0)
  expect(repo.load()?.inventory.green).toBe(0)
  raw = JSON.stringify({ ...migrated, daily: { ...migrated.daily, claimed: ['bonus'] } })
  expect(() => repo.load()).toThrow('Invalid claimed quest rewards')
})
