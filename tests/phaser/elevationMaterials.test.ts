import { describe, expect, it } from 'vitest'
import { WORLD_ELEVATION } from '@/domain/config'
import { createElevationMaterials, elevationLevelForHeight, elevationMaterialForLevel, elevationMaterialForWeather, groupElevationFaces, type ElevationMaterial, type ElevationMaterials } from '@/presentation/environments/elevationMaterials'
import { CITY_TERRAIN_ART, DESERT_TERRAIN_ART, KIDS_ROOM_TERRAIN_ART, MEADOW_TERRAIN_ART } from '@/presentation/environments/bitmapTerrainPalette'
import { hillMaterialsForEnvironment, kidsRoomHillMaterials } from '@/presentation/environments/hillMaterialProfiles'

const raised: ElevationMaterial<string> = {
  plateau: 'dark grass',
  slope: 'mossy rock',
  shading: MEADOW_TERRAIN_ART.day.raised,
}

describe('elevation material selection', () => {
  it('selects the base and raised textures independently, including the incoming slope', () => {
    const materials = createElevationMaterials('grass', raised)
    expect(materials).toHaveLength(2)
    expect(elevationMaterialForLevel(materials, 0)).toMatchObject({
      plateau: 'grass', slope: 'grass', shading: { slopeShadowStrength: 0, slopeLightStrength: 0 },
    })
    expect(elevationMaterialForLevel(materials, 1)).toBe(raised)
  })

  it('reuses the highest defined material for future levels and allows new entries', () => {
    const materials = createElevationMaterials('grass', raised)
    const second = { ...raised, plateau: 'bare rock', slope: 'cliff' }
    const extended: ElevationMaterials<string> = [...materials, second]
    expect(elevationMaterialForLevel(materials, 4)).toBe(raised)
    expect(elevationMaterialForLevel(extended, 1)).toBe(raised)
    expect(elevationMaterialForLevel(extended, 2)).toBe(second)
    expect(elevationMaterialForLevel(extended, 100)).toBe(second)
  })

  it('uses nominal canonical mesh heights, not fractional slope heights', () => {
    expect(elevationLevelForHeight(WORLD_ELEVATION.baseHeight)).toBe(0)
    expect(elevationLevelForHeight(WORLD_ELEVATION.baseHeight + WORLD_ELEVATION.levelHeight)).toBe(1)
    expect(elevationLevelForHeight(WORLD_ELEVATION.baseHeight + 3 * WORLD_ELEVATION.levelHeight)).toBe(3)
    for (const invalid of [-1, 0.5, Infinity, NaN]) {
      expect(() => elevationLevelForHeight(invalid)).toThrow('Invalid nominal terrain height')
      expect(() => elevationMaterialForLevel(createElevationMaterials('grass', raised), invalid)).toThrow('Invalid terrain material level')
    }
  })

  it('groups by actual level in ascending painter order, even for fallback levels', () => {
    const slope = { level: 2, id: 'slope' }
    const plateau = { level: 2, id: 'plateau' }
    const low = { level: 1, id: 'low' }
    const high = { level: 3, id: 'high' }
    expect(groupElevationFaces([high, slope, low, plateau])).toEqual([
      [1, [low]], [2, [slope, plateau]], [3, [high]],
    ])
    expect(groupElevationFaces([])).toEqual([])
  })

  it('preserves independently authored day/night raised shading in every theme', () => {
    for (const profile of [MEADOW_TERRAIN_ART, DESERT_TERRAIN_ART, CITY_TERRAIN_ART, KIDS_ROOM_TERRAIN_ART]) {
      for (const lighting of ['day', 'night'] as const) {
        const material = { plateau: 'top', slope: 'side', shading: profile[lighting].raised }
        const levels = createElevationMaterials('ground', material)
        expect(elevationMaterialForLevel(levels, 1).shading).toBe(profile[lighting].raised)
        expect(elevationMaterialForLevel(levels, 0).shading).not.toBe(profile[lighting].raised)
      }
    }
  })

  it('bakes a distinct summit treatment per theme in both lighting conditions', () => {
    const palettes = { grass: MEADOW_TERRAIN_ART, desert: DESERT_TERRAIN_ART, cityscape: CITY_TERRAIN_ART }
    const swatches = { ground: 'land', face: 'strata', summit: 'upper cap' }
    for (const night of [false, true]) {
      for (const environment of ['grass', 'desert', 'cityscape'] as const) {
        const { raised } = palettes[environment][night ? 'night' : 'day']
        const hills = hillMaterialsForEnvironment(environment, swatches, raised, night)
        const levels = createElevationMaterials(swatches.ground, ...hills)
        const lower = elevationMaterialForLevel(levels, 1)
        const summit = elevationMaterialForLevel(levels, 2)
        const style = environment === 'grass' || environment === 'desert' ? 'natural' : undefined
        expect(lower.relief).toBe(style)
        expect(summit.relief).toBe(style)
        expect(lower.shading).toBe(raised)
        expect(summit.shading.plateauGlaze).not.toBe(lower.shading.plateauGlaze)
        expect(summit.strata?.bands.length).toBeGreaterThan(1)
        expect(summit.plateau).toBe(swatches.summit)
        expect(summit.plateau).not.toBe(lower.plateau)
        expect(summit.slope).toBe(swatches.face)
        expect(lower.slope).toBe(swatches.face)
      }
    }
  })

  it.each(['day', 'night'] as const)('exposes slate and stronger ridge lighting above the Meadow pasture in clear %s', lighting => {
    const swatches = { ground: 'grass', face: 'mossy slate', summit: 'alpine grass' }
    const { raised } = MEADOW_TERRAIN_ART[lighting]
    const [lower, upper] = hillMaterialsForEnvironment('grass', swatches, raised, lighting === 'night')
    const pasture = elevationMaterialForWeather(lower, { snow: false, wet: false })
    const summit = elevationMaterialForWeather(upper, { snow: false, wet: false })
    expect(pasture).toMatchObject({ plateau: swatches.ground, slope: swatches.face, relief: 'natural' })
    expect(pasture.slopeTint).toBeDefined()
    expect(summit).toMatchObject({ plateau: swatches.summit, slope: swatches.face, relief: 'natural' })
    expect(summit.slopeTint).toBeDefined()
    expect(summit.slopeTint).not.toBe(pasture.slopeTint)
    expect(summit.strata?.bands).toHaveLength(3)
    expect(summit.shading.slopeLightStrength).toBeGreaterThan(pasture.shading.slopeLightStrength)
    expect(summit.shading.slopeShadowStrength).toBeGreaterThan(pasture.shading.slopeShadowStrength)
    for (const material of [lower, upper]) {
      expect(elevationMaterialForWeather(material, { snow: true, wet: false })).toBe(material)
      expect(elevationMaterialForWeather(material, { snow: false, wet: true })).toBe(material)
    }
  })

  it.each(['day', 'night'] as const)('uses distinct notebook pages and walnut rim textures in %s lighting', lighting => {
    const swatches = { paper: 'ruled ivory paper', pages: 'paper edge', walnut: 'rotated walnut', rim: 'dark walnut rim' }
    const { raised } = KIDS_ROOM_TERRAIN_ART[lighting]
    const materials = createElevationMaterials('carpet', ...kidsRoomHillMaterials(swatches, raised, lighting === 'night'))
    const notebook = elevationMaterialForLevel(materials, 1)
    const tabletop = elevationMaterialForLevel(materials, 2)
    expect(notebook).toMatchObject({ plateau: swatches.paper, slope: swatches.pages })
    expect(notebook.shading).toBe(raised)
    expect(notebook.strata?.bands).toEqual([4, 9, 14, 19])
    expect(tabletop).toMatchObject({ plateau: swatches.walnut, slope: swatches.rim })
    expect(tabletop.shading).toEqual({
      ...raised, plateauGlaze: lighting === 'night' ? 'rgba(202,182,142,0.13)' : 'rgba(255,243,211,0.07)',
    })
    expect(tabletop.strata?.color).not.toEqual(notebook.strata?.color)
    expect(elevationMaterialForWeather(tabletop, { snow: false, wet: false })).toBe(tabletop)
  })
})
