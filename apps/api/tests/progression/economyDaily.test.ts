import { describe, expect, it } from 'vitest'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { addEconomyTransaction, emptyEconomyDaily } from '../../src/progression/economyDaily.js'

function transaction(type: PaintTransaction['type'], delta: PaintTransaction['delta']): PaintTransaction {
  return { id: 'paint:test', kind: 'paint-transaction', schemaVersion: 1, sequence: 1, timestamp: 0,
    type, sourceId: 'test', economyVersion: 1, delta }
}

describe('daily economy totals', () => {
  it('tracks every reward source and purchase by color, excluding opening balances', () => {
    const totals = emptyEconomyDaily()
    addEconomyTransaction(totals, transaction('opening-balance', { rose: 100 }))
    for (const type of ['quest-reward', 'inbox-gift', 'driver-level-reward', 'live-event-reward'] as const) {
      addEconomyTransaction(totals, transaction(type, { rose: 2, cyan: 1 }))
      expect(totals.grantedBySource[type].rose).toBe(2)
      expect(totals.grantedBySource[type].cyan).toBe(1)
    }
    addEconomyTransaction(totals, transaction('paint-purchase', { rose: -3 }))
    expect(totals.granted.rose).toBe(8)
    expect(totals.granted.cyan).toBe(4)
    expect(totals.spent.rose).toBe(3)
  })

  it('keeps both sides of conversions separate from grants and purchases', () => {
    const totals = emptyEconomyDaily()
    addEconomyTransaction(totals, transaction('paint-conversion', { rose: -10, magenta: 1 }))
    expect(totals.conversions.spent.rose).toBe(10)
    expect(totals.conversions.granted.magenta).toBe(1)
    expect(totals.spent.rose).toBe(0)
    expect(totals.granted.magenta).toBe(0)
    expect(emptyEconomyDaily().conversions.spent.rose).toBe(0)
  })
})
