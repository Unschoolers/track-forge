import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { CAR_PALETTE, convertPaintCans, createPaintInventory, nextPaintRarity, paintTotal } from '@/domain/progression/carPaint'
import { decodePaintTransaction, paintConversionSourceId } from '@/domain/progression/paintTransaction'
import { auditPaintWallet, summarizePaintEconomy } from '@/domain/progression/paintEconomyAudit'
import { CAR_IDS } from '@/domain/carId'

it('converts exactly one tier within each exclusive car palette, only for unlocked paints with at least 10 cans and never above super rare', () => {
  const inventory = createPaintInventory(10)
  for (const car of CAR_IDS) {
    const palette = CAR_PALETTE[car]
    const garage = { [car]: { owned: palette, equipped: 'factory' as const } }
    for (const [index, color] of palette.entries()) {
      const target = palette[index + 1]
      expect(nextPaintRarity(car, color)).toBe(target)
      expect(convertPaintCans({ ...inventory, [color]: 9 }, car, color, garage)).toBeNull()
      expect(convertPaintCans(createPaintInventory(100), car, color, {})).toBeNull()
      const converted = convertPaintCans(inventory, car, color, garage)
      if (!target) expect(converted).toBeNull()
      else {
        expect(converted).toEqual({ ...inventory, [color]: 0, [target]: 11 })
        expect(paintTotal(requireFixture(converted))).toBe(151)
      }
    }
  }
  expect(convertPaintCans(inventory, 'blue', 'rose', { blue: { owned: ['rose'], equipped: 'factory' } })).toBeNull()
})

it('reconciles mixed debit/credit history without misclassifying it as drops or unlocks', () => {
  const opening = requireFixture(decodePaintTransaction({ id: 'paint:opening', kind: 'paint-transaction', schemaVersion: 1,
    economyVersion: 1, sequence: 1, timestamp: 1, type: 'opening-balance', sourceId: 'opening', delta: { cyan: 100 } }))
  const conversion = { id: 'paint:convert:blue:cyan:1', kind: 'paint-transaction', schemaVersion: 1,
    economyVersion: 1, sequence: 2, timestamp: 2, type: 'paint-conversion', sourceId: 'convert:blue:cyan:1',
    delta: { cyan: -100, turquoise: 1 } }
  const decoded = requireFixture(decodePaintTransaction(conversion))
  expect(decoded).not.toBeNull()
  expect(decodePaintTransaction({ ...conversion, delta: { cyan: -100, violet: 1 } })).toBeNull()
  expect(decodePaintTransaction({ ...conversion, delta: { cyan: -99, turquoise: 1 } })).toBeNull()
  const sourceId = paintConversionSourceId('blue', 'cyan', 1)
  expect(sourceId).toBe('convert-v2:blue:cyan:1')
  const current = requireFixture(decodePaintTransaction({ ...conversion, id: `paint:${sourceId}`, sourceId, delta: { cyan: -10, turquoise: 1 } }))
  expect(decodePaintTransaction({ ...conversion, delta: { cyan: -10, turquoise: 1 } })).toBeNull()
  expect(decodePaintTransaction({ ...current, delta: { cyan: -100, turquoise: 1 } })).toBeNull()
  expect(decodePaintTransaction({ ...current, delta: { cyan: -10, violet: 1 } })).toBeNull()
  expect(auditPaintWallet({ ...createPaintInventory(), cyan: 90, turquoise: 1 }, 2, [current, opening]).matches).toBe(true)
  expect(summarizePaintEconomy([current])).toMatchObject({ claims: 0, unlocks: 0, issues: {} })
  expect(decodePaintTransaction({ ...conversion, delta: { cyan: -9, turquoise: 1 } })).toBeNull()
  expect(auditPaintWallet({ ...createPaintInventory(), turquoise: 1 }, 2, [decoded, opening]).matches).toBe(true)
  expect(summarizePaintEconomy([decoded])).toMatchObject({ claims: 0, unlocks: 0, issues: {} })
})
