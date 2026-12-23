import { describe, expect, it } from 'vitest'
import { CAR_PALETTE, PAINT_COLORS, PAINT_IDS, createPaintInventory, decodePaintGarage, getCarPaint, paintRarity, paintUnlockCost, selectCarPaint } from '@/domain/progression/carPaint'
import { factoryPaintId } from '@/domain/progression/paintColors'
import { newQuestLedger, type QuestLedger } from '@/domain/progression/quests'
import { QuestService } from '@/application/progression/questService'
import { recolorBodyPixels } from '@/presentation/vehiclePaintArt'

describe('paint shop', () => {
  it('has four exclusive colors per car and rejects mixed currency', () => {
    expect(Object.values(CAR_PALETTE).every(colors => colors.length === 4)).toBe(true)
    expect(new Set(Object.values(CAR_PALETTE).flat()).size).toBe(PAINT_IDS.length)
    expect(selectCarPaint(undefined, createPaintInventory(29), 'blue', 'violet')).toBeNull()
    expect(selectCarPaint(undefined, { ...createPaintInventory(100), violet: 29 }, 'blue', 'violet')).toBeNull()
  })

  it.each([
    ['cyan', 80], ['turquoise', 50], ['violet', 30], ['silver', 15],
  ] as const)('requires exactly the matching price for %s', (paint, cost) => {
    expect(selectCarPaint(undefined, { ...createPaintInventory(100), [paint]: cost - 1 }, 'blue', paint)).toBeNull()
    const purchased = selectCarPaint(undefined, { ...createPaintInventory(), [paint]: cost }, 'blue', paint)
    expect(purchased?.inventory[paint]).toBe(0)
    expect(purchased?.garage.blue?.owned).toContain(paint)
  })

  it('keeps common unlock IDs while swapping their displayed colors', () => {
    expect(PAINT_COLORS[CAR_PALETTE.blue[0]].label).toBe('Lime')
    expect(PAINT_COLORS[CAR_PALETTE.green[0]].label).toBe('Cyan')
    const garage = { blue: { owned: ['cyan'], equipped: 'cyan' }, green: { owned: ['lime'], equipped: 'lime' } } as const
    const inventory = createPaintInventory()
    expect(selectCarPaint(garage, inventory, 'blue', 'cyan')?.inventory).toEqual(inventory)
    expect(selectCarPaint(garage, inventory, 'green', 'lime')?.inventory).toEqual(inventory)
    expect(decodePaintGarage(garage)).toEqual(garage)
  })

  it('swaps rally and truck appearance without changing their earned paint slots', () => {
    expect(CAR_PALETTE.green[2]).toBe('green')
    expect(CAR_PALETTE.yellow[1]).toBe('black')
    expect(PAINT_COLORS.green).toMatchObject({ visualId: 'black', label: 'Black', swatch: '#222832' })
    expect(PAINT_COLORS.black).toMatchObject({ visualId: 'green', label: 'Green', swatch: '#32d65a' })
    expect(paintRarity('green', 'green')).toBe('Rare')
    expect(paintRarity('yellow', 'black')).toBe('Uncommon')
    expect(paintUnlockCost('green', 'green')).toBe(30)
    expect(paintUnlockCost('yellow', 'black')).toBe(50)
    const garage = { green: { owned: ['green'], equipped: 'green' }, yellow: { owned: ['black'], equipped: 'black' } } as const
    const inventory = { ...createPaintInventory(), green: 7, black: 13 }
    expect(decodePaintGarage(garage)).toEqual(garage)
    expect(selectCarPaint(garage, inventory, 'green', 'green')).toEqual({ garage, inventory })
    expect(selectCarPaint(garage, inventory, 'yellow', 'black')).toEqual({ garage, inventory })
    const factoryGarage = { ...garage, green: { ...garage.green, equipped: 'factory' }, yellow: { ...garage.yellow, equipped: 'factory' } } as const
    expect(selectCarPaint(factoryGarage, inventory, 'green', 'green')).toEqual({ garage: { ...factoryGarage, green: garage.green }, inventory })
    expect(selectCarPaint(factoryGarage, inventory, 'yellow', 'black')).toEqual({ garage: { ...factoryGarage, yellow: garage.yellow }, inventory })
  })

  it('keeps every visual atlas cell unique and resolves factory colors by appearance', () => {
    expect(new Set(PAINT_IDS.map(id => PAINT_COLORS[id].visualId))).toEqual(new Set(PAINT_IDS))
    expect(factoryPaintId('blue')).toBe('blue')
    expect(factoryPaintId('red')).toBe('red')
    expect(factoryPaintId('green')).toBe('black')
    expect(factoryPaintId('yellow')).toBe('yellow')
  })

  it('charges once per car and offers free re-equipping and factory reset', () => {
    const purchased = selectCarPaint(undefined, { ...createPaintInventory(), violet: 30 }, 'blue', 'violet')
    if (!purchased) throw Error('Purchase should succeed')
    expect(purchased.inventory.violet).toBe(0)
    expect(getCarPaint(purchased.garage, 'blue')).toEqual({ owned: ['violet'], equipped: 'violet' })
    expect(selectCarPaint(purchased.garage, createPaintInventory(100), 'red', 'violet')).toBeNull()
    const factory = selectCarPaint(purchased.garage, purchased.inventory, 'blue', 'factory')
    if (!factory) throw Error('Factory color must be free')
    expect(selectCarPaint(factory.garage, factory.inventory, 'blue', 'violet')).toEqual(purchased)
    expect(decodePaintGarage(purchased.garage)).toEqual(purchased.garage)
    expect(decodePaintGarage({ blue: { owned: [], equipped: 'violet' } })).toBeNull()
  })

  it('does not spend cans or equip paint when persistence fails', () => {
    const now = Date.UTC(2026, 10, 23)
    let stored: QuestLedger = { ...newQuestLedger(now), balance: 30, inventory: { ...createPaintInventory(), violet: 30 } }
    let writable = false
    const service = new QuestService({ load: () => stored, save: next => {
      if (!writable) return false
      stored = next
      return true
    } })
    service.paint(now, 'blue', 'violet')
    expect(service.snapshot(now).ledger.balance).toBe(30)
    expect(getCarPaint(service.snapshot(now).ledger.paintGarage, 'blue').equipped).toBe('factory')
    expect(service.snapshot(now).error).not.toBeNull()
    writable = true
    service.paint(now, 'blue', 'violet')
    expect(service.snapshot(now).ledger.balance).toBe(0)
    expect(getCarPaint(stored.paintGarage, 'blue').equipped).toBe('violet')
  })

  it('recolors body-hue pixels while retaining neutral, unrelated and transparent pixels', () => {
    const data = new Uint8ClampedArray([20, 110, 200, 129, 90, 90, 90, 255, 255, 30, 30, 255, 20, 110, 200, 0])
    const original = [...data]
    const mask = new Uint8ClampedArray(data.length)
    recolorBodyPixels(data, 'blue', 'violet', mask)
    expect([...mask]).toEqual([0, 0, 0, 129, ...Array(12).fill(0)])
    expect([...data.slice(0, 3)]).not.toEqual(original.slice(0, 3))
    expect(data[3]).toBe(129)
    expect([...data.slice(4)]).toEqual(original.slice(4))
  })
})
