import { requireFixture } from '../fixtures/requireFixture'
import { expect, it } from 'vitest'
import { CAR_PALETTE, convertPaintCans, createPaintInventory, isPaintConversionBatchCount, maxPaintConversionBatches, nextPaintRarity, paintTotal } from '@/domain/progression/carPaint'
import { decodePaintTransaction, paintConversionSourceId, validPaintConversion } from '@/domain/progression/paintTransaction'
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

it('converts whole batches without touching ownership or the remaining cans', () => {
  const inventory = { ...createPaintInventory(), cyan: 67, turquoise: 4 }
  const garage = { blue: { owned: ['cyan'] as const, equipped: 'cyan' as const } }
  expect(maxPaintConversionBatches(60)).toBe(6)
  expect(maxPaintConversionBatches(67)).toBe(6)
  expect(maxPaintConversionBatches(9)).toBe(0)
  expect(convertPaintCans(inventory, 'blue', 'cyan', garage, 6)).toEqual({ ...inventory, cyan: 7, turquoise: 10 })
  expect(inventory.cyan).toBe(67)
  expect(garage.blue.equipped).toBe('cyan')
  expect(convertPaintCans(inventory, 'blue', 'cyan', garage, 7)).toBeNull()
  expect(convertPaintCans(inventory, 'blue', 'cyan', {}, 6)).toBeNull()
  expect(convertPaintCans(inventory, 'blue', 'silver', garage, 2)).toBeNull()
  expect(convertPaintCans({ ...inventory, turquoise: Number.MAX_SAFE_INTEGER }, 'blue', 'cyan', garage, 2)).toBeNull()
})

it('rejects malformed counts and prices that cannot be represented safely', () => {
  const inventory = { ...createPaintInventory(), cyan: 60 }
  const garage = { blue: { owned: ['cyan'] as const, equipped: 'factory' as const } }
  for (const count of [0, -1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER, '2', null, undefined]) {
    expect(isPaintConversionBatchCount(count)).toBe(false)
    if (count !== undefined) expect(convertPaintCans(inventory, 'blue', 'cyan', garage, count as number)).toBeNull()
  }
  for (const available of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER + 1]) {
    expect(maxPaintConversionBatches(available)).toBe(0)
  }
  const maximum = maxPaintConversionBatches(Number.MAX_SAFE_INTEGER)
  expect(isPaintConversionBatchCount(maximum)).toBe(true)
  expect(isPaintConversionBatchCount(maximum + 1)).toBe(false)
})

it('binds batch receipt identity to the exact count, revision, color and price', () => {
  const sourceId = paintConversionSourceId('blue', 'cyan', 12, 6)
  expect(sourceId).toBe('convert-v3:blue:cyan:12:6')
  expect(paintConversionSourceId('blue', 'cyan', 12, 1)).toBe('convert-v2:blue:cyan:12')
  expect(validPaintConversion(sourceId, { cyan: -60, turquoise: 6 })).toBe(true)
  for (const delta of [{ cyan: -10, turquoise: 6 }, { cyan: -60, turquoise: 1 },
    { cyan: -60, violet: 6 }, { cyan: -60, turquoise: 6, silver: 1 }]) {
    expect(validPaintConversion(sourceId, delta)).toBe(false)
  }
  for (const invalid of ['convert-v3:blue:cyan:12', 'convert-v3:blue:cyan:12:1',
    'convert-v3:blue:cyan:12:06', 'convert-v3:blue:cyan:012:6', 'convert-v3:blue:cyan:12:6:',
    'convert-v3:blue:cyan:12:900719925474100', 'convert-v2:blue:cyan:12:6',
    'convert-v3:blue:rose:12:6', 'convert-v3:blue:silver:12:6']) {
    expect(validPaintConversion(invalid, { cyan: -60, turquoise: 6 })).toBe(false)
  }
  expect(() => paintConversionSourceId('blue', 'cyan', 0, 2)).toThrow(RangeError)
  expect(() => paintConversionSourceId('blue', 'cyan', 12, 0)).toThrow(RangeError)
  const receipt = { id: `paint:${sourceId}`, kind: 'paint-transaction', schemaVersion: 1,
    economyVersion: 1, sequence: 2, timestamp: 2, type: 'paint-conversion', sourceId,
    delta: { cyan: -60, turquoise: 6 } }
  expect(decodePaintTransaction(receipt)).toMatchObject({ sourceId, delta: receipt.delta })
  expect(decodePaintTransaction({ ...receipt, id: 'paint:other' })).toBeNull()
  expect(decodePaintTransaction({ ...receipt, delta: { cyan: -60, turquoise: 5 } })).toBeNull()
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
