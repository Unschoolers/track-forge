import { describe, expect, it } from 'vitest'
import { zoneMaterialColor, type ArtMaterial } from '@/presentation/environments/zoneArtMaterials'

const STONE: ArtMaterial = { albedo: '#887f70', finish: 'stone' }
const FLAT = { x: 0, y: 0 }
const SUNWARD = { x: .53, y: .45 }
const AWAY = { x: -.53, y: -.45 }
const intensity = (rgb: readonly number[]): number => rgb.reduce((sum, channel) => sum + channel, 0)

describe('baked zone material lighting', () => {
  it('preserves flat daytime albedo and lights sun-facing relief above recesses', () => {
    const flat = zoneMaterialColor(STONE, FLAT, false)
    const shoulder = zoneMaterialColor(STONE, SUNWARD, false)
    const recess = zoneMaterialColor(STONE, AWAY, false)

    expect(flat).toEqual([136, 127, 112])
    expect(intensity(shoulder)).toBeGreaterThan(intensity(flat))
    expect(intensity(recess)).toBeLessThan(intensity(flat))
  })

  it('grades night cooler and darker while preserving directional relief', () => {
    const night = zoneMaterialColor(STONE, FLAT, true)
    const day = zoneMaterialColor(STONE, FLAT, false)

    expect(intensity(night)).toBeLessThan(intensity(day))
    expect((night[2] ?? 0) / (night[0] ?? 1)).toBeGreaterThan((day[2] ?? 0) / (day[0] ?? 1))
    expect(intensity(zoneMaterialColor(STONE, SUNWARD, true))).toBeGreaterThan(intensity(night))
    expect(intensity(zoneMaterialColor(STONE, AWAY, true))).toBeLessThan(intensity(night))
  })

  it('retains finish-specific contrast and keeps the channels in gamut', () => {
    const white: ArtMaterial = { albedo: '#fffffe', finish: 'leaf' }
    const leaf = intensity(zoneMaterialColor(white, AWAY, false))
    const cloth = intensity(zoneMaterialColor({ ...white, finish: 'cloth' }, AWAY, false))

    expect(leaf).toBeLessThan(cloth)
    expect(zoneMaterialColor(white, SUNWARD, false).every(channel => Number.isInteger(channel) && channel <= 255 && channel >= 0)).toBe(true)
  })
})
