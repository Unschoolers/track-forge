import { expect, it } from 'vitest'
import { decodePaintTransaction } from '@/domain/progression/paintTransaction'
import { paintEconomyIssues, summarizePaintEconomy } from '@/domain/progression/paintEconomyAudit'

const sourceId = 'driver:level:2'
const receipt = {
  id: 'paint:' + sourceId, kind: 'paint-transaction', schemaVersion: 1,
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
