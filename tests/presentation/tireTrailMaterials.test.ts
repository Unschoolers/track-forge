import { expect, it } from 'vitest'
import { tireMaterial, TIRE_TRAIL_PROFILES } from '@/presentation/tireTrailMaterials'

it('uses the actual environment for ordinary off-road wheel compression', () => {
  expect(tireMaterial('grass', 'grass', false, false)).toBe('grass')
  expect(tireMaterial('desert', 'grass', false, false)).toBe('sand')
  expect(tireMaterial('kids-room', 'grass', false, false)).toBe('carpet')
  expect(tireMaterial('cityscape', 'grass', false, false)).toBeUndefined()
  expect(tireMaterial('grass', 'grass', true, false)).toBe('mud')
  expect(tireMaterial('grass', 'dirt', false, false)).toBe('dirt')
  expect(tireMaterial('desert', 'dirt', false, false)).toBe('sand')
})
it('keeps urban and paved materials clean except for slipping or braking', () => {
  expect(tireMaterial('cityscape', 'street', false, false)).toBeUndefined()
  expect(tireMaterial('cityscape', 'street', false, true)).toBe('rubber')
  expect(tireMaterial('cityscape', 'street', true, true)).toBe('wet-rubber')
  expect(tireMaterial('cityscape', 'grass', false, true)).toBe('rubber')
  expect(tireMaterial('kids-room', 'ice', false, false)).toBeUndefined()
})
it('preserves snow appearance and makes carpet recover faster than loose sand', () => {
  expect(TIRE_TRAIL_PROFILES.snow).toMatchObject({ center: 0x577797, rim: 0xfafdff, width: 1, strength: 1, fadeInterval: 4, expiry: 48 })
  expect(TIRE_TRAIL_PROFILES.carpet.fadeInterval).toBeLessThan(TIRE_TRAIL_PROFILES.sand.fadeInterval)
  expect(TIRE_TRAIL_PROFILES.carpet.expiry).toBeLessThan(TIRE_TRAIL_PROFILES.sand.expiry)
  expect(TIRE_TRAIL_PROFILES.carpet.center).not.toBe(TIRE_TRAIL_PROFILES.grass.center)
})
