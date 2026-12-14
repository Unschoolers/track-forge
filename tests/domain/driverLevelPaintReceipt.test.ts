import { expect, it } from 'vitest'
import { decodePaintTransaction } from '@/domain/progression/paintTransaction'
import { paintEconomyIssues, summarizePaintEconomy } from '@/domain/progression/paintEconomyAudit'

const sourceId = 'driver:level:2'
const receipt = {
  id: `paint:${sourceId}`, kind: 'paint-transaction', schemaVersion: 1,
  economyVersion: 1, sequence: 2, timestamp: 1000, type: 'driver-level-reward',
  sourceId, driverLevels: { from: 1, to: 2 }, delta: { cyan: 5, turquoise: 5 },
}

it('accepts the exact reward for an individual claimed level without counting it as a quest', () => {
  const tx = decodePaintTransaction(receipt)
  expect(tx).not.toBeNull()
  if (!tx) throw new Error('Expected valid receipt.')
  expect(paintEconomyIssues(tx)).toEqual([])
  expect(summarizePaintEconomy([tx])).toMatchObject({ claims: 0, issues: {} })
})

it('rejects mismatched rewards, invalid level ranges and malformed source identities', () => {
  expect(decodePaintTransaction({ ...receipt, delta: { cyan: 11 } })).toBeNull()
  expect(decodePaintTransaction({ ...receipt, driverLevels: { from: 2, to: 2 } })).toBeNull()
  expect(decodePaintTransaction({ ...receipt, driverLevels: { from: 0, to: 9999 } })).toBeNull()
  expect(decodePaintTransaction({ ...receipt, sourceId: 'quest:daily:1:win' })).toBeNull()
})

it('retains uncapped historical receipts and validates new capped claims separately', () => {
  const level6 = { ...receipt, id: 'paint:driver:level:6', sourceId: 'driver:level:6', driverLevels: { from: 5, to: 6 } }
  const legacy = decodePaintTransaction({ ...level6, delta: { cyan: 30 } })
  const current = decodePaintTransaction({ ...level6, driverLevels: { ...level6.driverLevels, policy: 2 }, delta: { cyan: 25 } })
  expect(legacy).not.toBeNull()
  expect(current?.driverLevels?.policy).toBe(2)
  if (!legacy || !current) throw new Error('Expected valid receipts.')
  expect(paintEconomyIssues(legacy)).toEqual([])
  expect(paintEconomyIssues(current)).toEqual([])
  expect(decodePaintTransaction({ ...level6, delta: { cyan: 25 } })).toBeNull()
  expect(decodePaintTransaction({ ...level6, driverLevels: { ...level6.driverLevels, policy: 2 }, delta: { cyan: 30 } })).toBeNull()
})
