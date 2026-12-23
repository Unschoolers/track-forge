import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import type { PaintGarage } from '@/domain/progression/carPaint'
import { SHOP_EFFECTS, SHOP_FINISHES, SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { effectPalette, isShopTrialAppearance, resolveShopAppearance, shopAppearanceWithTrial, shopEffectColor, shopTrialItem } from '@/domain/progression/shopAppearance'
import { MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'

const garage = {
  blue: { equipped: 'violet', owned: ['violet'] },
  red: { equipped: 'gold', owned: ['gold'] },
} as const satisfies PaintGarage

it('offers every paid finish and effect on each car without turning factory paint into an earned swatch', () => {
  expect(SHOP_PREVIEW_ITEMS).toEqual(['metallic', 'chrome', 'pearlescent', 'neon', 'streaks', 'smoke', 'lightTrails'])
  expect(effectPalette(undefined)).toEqual([])
  for (const car of CAR_IDS) {
    for (const item of SHOP_FINISHES) {
      expect(resolveShopAppearance({ car, garage: undefined, item })).toEqual({ car, paint: 'factory', finish: item })
    }
    for (const item of SHOP_EFFECTS) {
      expect(resolveShopAppearance({ car, garage: undefined, item, color: 'red' })).toBeUndefined()
    }
  }
})

it('uses the garage-wide earned palette for Neon, keeping the body paint on its own car', () => {
  const input = { car: 'blue', garage } as const
  const before = structuredClone(garage)
  expect(effectPalette(garage)).toEqual(['violet', 'gold'])
  const metal = resolveShopAppearance({ ...input, item: 'metallic', color: 'gold' })
  expect(metal).toEqual({ car: 'blue', paint: 'violet', finish: 'metallic' })
  const neon = resolveShopAppearance({ ...input, item: 'neon', color: 'gold' })
  expect(neon).toEqual({ car: 'blue', paint: 'violet', finish: 'matte', neon: 'gold' })
  expect(resolveShopAppearance({ ...input, item: 'neon', color: 'green' })).toBeUndefined()
  expect(garage).toEqual(before)
})

it('rejects extra trial effects and changes in the player’s paint or equipped skin', () => {
  const appearance = { car: 'blue', paint: 'violet', finish: 'metallic' } as const
  expect(isShopTrialAppearance(appearance, garage)).toBe(true)
  expect(isShopTrialAppearance({ ...appearance, neon: 'gold' }, garage)).toBe(false)
  expect(isShopTrialAppearance({ ...appearance, paint: 'gold' }, garage)).toBe(false)
  expect(isShopTrialAppearance({ ...appearance, skin: VINTAGE_SKIN_ID }, garage)).toBe(false)
  expect(isShopTrialAppearance(appearance, undefined)).toBe(false)
  expect(isShopTrialAppearance({ ...appearance, finish: 'matte' }, garage)).toBe(false)
})

it('previews a finish on stock bodywork when the equipped artwork has fixed colors', () => {
  const input = { car: 'green', garage, skin: SLEIGH_SKIN_ID } as const
  const metal = { car: 'green', paint: 'factory', finish: 'metallic' } as const
  expect(resolveShopAppearance({ ...input, item: 'metallic' })).toEqual(metal)
  expect(isShopTrialAppearance(metal, garage, SLEIGH_SKIN_ID)).toBe(true)
  expect(isShopTrialAppearance(metal, garage, MONSTER_TRUCK_SKIN_ID)).toBe(false)
  expect(resolveShopAppearance({ ...input, item: 'neon', color: 'gold' }))
    .toEqual({ car: 'green', skin: SLEIGH_SKIN_ID, paint: 'factory', finish: 'matte', neon: 'gold' })
  expect(resolveShopAppearance({ ...input, item: 'metallic', skin: VINTAGE_SKIN_ID })).toBeUndefined()
})

it.each(SHOP_EFFECTS)('restores the single %s trial and rejects extra effects', item => {
  const appearance = resolveShopAppearance({ car: 'blue', garage, item, color: 'gold' })
  expect(appearance).toEqual({ car: 'blue', paint: 'violet', finish: 'matte', [item]: 'gold' })
  if (!appearance) throw new Error('Expected the selected appearance')
  expect(shopTrialItem(appearance)).toBe(item)
  expect(shopEffectColor(appearance, item)).toBe('gold')
  expect(isShopTrialAppearance(appearance, garage)).toBe(true)
  expect(isShopTrialAppearance({ ...appearance, finish: 'pearlescent' }, garage)).toBe(false)
})

it('overlays a Light trails trial independently without clearing the confirmed paint or other effects', () => {
  const equipped = { car: 'blue', paint: 'violet', finish: 'metallic', neon: 'gold', streaks: 'violet', smoke: 'gold', lightTrails: 'violet' } as const
  const trial = resolveShopAppearance({ car: 'blue', garage, item: 'lightTrails', color: 'gold' })
  expect(shopAppearanceWithTrial(equipped, trial)).toEqual({ ...equipped, lightTrails: 'gold' })
  const finish = resolveShopAppearance({ car: 'blue', garage, item: 'chrome' })
  expect(shopAppearanceWithTrial(equipped, finish)).toEqual({ ...equipped, finish: 'chrome' })
})
