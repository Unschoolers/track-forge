import { expect, it } from 'vitest'
import type { PaintGarage } from '@/domain/progression/carPaint'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import type { ShopWallet } from '@/domain/progression/shopWallet'
import { SLEIGH_SKIN_ID } from '@/domain/progression/vehicleSkinId'

const garage = {
  blue: { owned: ['silver', 'cyan'], equipped: 'cyan' },
  red: { owned: ['gold'], equipped: 'gold' },
} as const satisfies PaintGarage
const blueWallet = {
  coins: 3,
  owned: [{ car: 'blue', item: 'metallic' }, { car: 'blue', item: 'neon' }],
  equipped: { blue: { finish: 'metallic', neon: 'gold' } },
} as const satisfies ShopWallet

it('defaults to Matte on factory and previously unlocked Super Rare paint', () => {
  expect(equippedShopAppearance({ car: 'green', garage })).toEqual({ car: 'green', paint: 'factory', finish: 'matte' })
  expect(equippedShopAppearance({ car: 'red', garage })).toEqual({ car: 'red', paint: 'gold', finish: 'matte' })
})

it('combines purchased Metallic and a swatch earned on another car with the current body color', () => {
  expect(equippedShopAppearance({ car: 'blue', garage, wallet: blueWallet }))
    .toEqual({ car: 'blue', paint: 'cyan', finish: 'metallic', neon: 'gold' })
  expect(equippedShopAppearance({ car: 'red', garage, wallet: blueWallet }))
    .toEqual({ car: 'red', paint: 'gold', finish: 'matte' })
})

it('ignores unequipped purchases, unowned effects and locked swatches independently', () => {
  expect(equippedShopAppearance({ car: 'blue', garage, wallet: { ...blueWallet, equipped: {} } }))
    .toEqual({ car: 'blue', paint: 'cyan', finish: 'matte' })
  const wallet = { ...blueWallet, owned: [{ car: 'blue', item: 'neon' }] } as const
  expect(equippedShopAppearance({ car: 'blue', garage, wallet }))
    .toEqual({ car: 'blue', paint: 'cyan', finish: 'matte', neon: 'gold' })
  expect(equippedShopAppearance({ car: 'blue', garage: undefined, wallet: blueWallet }))
    .toEqual({ car: 'blue', paint: 'factory', finish: 'metallic' })
})

it('preserves fixed Sleigh artwork and allows the independent Neon selection', () => {
  const wallet = {
    coins: 0, owned: [{ car: 'green', item: 'metallic' }, { car: 'green', item: 'neon' }],
    equipped: { green: { finish: 'metallic', neon: 'gold' } },
  } as const satisfies ShopWallet
  const before = structuredClone(wallet)
  expect(equippedShopAppearance({ car: 'green', garage, wallet, skin: SLEIGH_SKIN_ID }))
    .toEqual({ car: 'green', paint: 'factory', skin: SLEIGH_SKIN_ID, finish: 'matte', neon: 'gold' })
  expect(equippedShopAppearance({ car: 'green', garage, wallet }))
    .toEqual({ car: 'green', paint: 'factory', finish: 'metallic', neon: 'gold' })
  expect(wallet).toEqual(before)
})

it('resolves four distinct earned effect swatches alongside Pearlescent', () => {
  const extendedGarage = { ...garage, red: { owned: ['gold', 'orange'], equipped: 'gold' } } as const
  const equipment = { finish: 'pearlescent', neon: 'cyan', streaks: 'gold', smoke: 'orange', lightTrails: 'silver' } as const
  const wallet: ShopWallet = { coins: 0, equipped: { blue: equipment }, owned: [
    { car: 'blue', item: 'pearlescent' }, { car: 'blue', item: 'neon' },
    { car: 'blue', item: 'streaks' }, { car: 'blue', item: 'smoke' }, { car: 'blue', item: 'lightTrails' },
  ] }
  expect(equippedShopAppearance({ car: 'blue', garage: extendedGarage, wallet })).toEqual({ car: 'blue', paint: 'cyan', ...equipment })
  expect(equippedShopAppearance({ car: 'blue', garage, wallet })).toEqual({
    car: 'blue', paint: 'cyan', finish: 'pearlescent', neon: 'cyan', streaks: 'gold', lightTrails: 'silver',
  })
})
