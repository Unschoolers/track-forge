import { describe, expect, it } from 'vitest'
import { raceBoundsVisibility, raceTileVisibility } from '@/phaser/rendering/raceTileVisibility'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { groupRaceAtlasFrames, planRaceAtlas, MAX_RACE_TILE_RESOLUTION, RACE_ATLAS_BUDGET, RACE_ATLAS_DEPTHS } from '@/phaser/rendering/raceBitmapAtlas'

describe('race atlas memory budget', () => {
  it('keeps baked approach shadows, deck and walls on the correct sides of vehicles', () => {
    const [road, terrain, approach, deck, walls] = RACE_ATLAS_DEPTHS
    expect(terrain).toBeLessThan(road)
    expect(road).toBeLessThan(approach)
    expect(approach).toBeLessThan(WORLD_RENDER_DEPTH.vehicleShadow)
    expect(deck).toBeGreaterThan(WORLD_RENDER_DEPTH.lowerVehicle)
    expect(walls).toBeGreaterThan(deck)
    expect(walls).toBeLessThan(WORLD_RENDER_DEPTH.upperVehicle)
  })

  it('bakes small tracks above world resolution without exceeding the page or memory budget', () => {
    const plan = planRaceAtlas(80)
    expect(plan.resolution).toBe(MAX_RACE_TILE_RESOLUTION)
    expect(plan.resolution).toBeGreaterThan(256)
    expect(plan.pages.reduce((count, page) => count + page.count, 0)).toBe(80)
    expect(plan.pages.every(page => page.width <= 1024 && page.height <= 1024)).toBe(true)
    expect(plan.bytes).toBeLessThanOrEqual(RACE_ATLAS_BUDGET)
  })

  it('bakes every sparse tile for an NJ-scale race within the actual page budget', () => {
    const count = 1_100
    const plan = planRaceAtlas(count)
    expect(plan.resolution).toBeLessThan(256)
    expect(plan.resolution).toBeGreaterThan(128)
    expect(plan.pages.reduce((total, page) => total + page.count, 0)).toBe(count)
    expect(plan.bytes).toBe(plan.pages.reduce((bytes, page) => bytes + page.width * page.height * 4, 0))
    expect(plan.bytes).toBeLessThanOrEqual(RACE_ATLAS_BUDGET)
    expect(plan.pages.every(page => page.width <= 1024 && page.height <= 1024)).toBe(true)
  })

  it('packs eight daylight cells without the six unused slots of a seven-column sheet', () => {
    const plan = planRaceAtlas(8, 10 * 1024 ** 2, { pageSize: 2048, maxResolution: 256 })
    expect(plan.resolution).toBe(256)
    expect(plan.pages).toEqual([{ count: 8, columns: 4, width: 1032, height: 516 }])
    expect(plan.bytes).toBe(8 * 258 ** 2 * 4)
  })

  it('does not allocate any pages for empty layers', () => {
    expect(planRaceAtlas(0)).toMatchObject({ pages: [], bytes: 0 })
  })
})


it('groups visible tiles by texture page without losing tiles or disturbing order within a page', () => {
  const frames = [
    { texture: 'page-b', frame: '1' },
    { texture: 'page-a', frame: '2' },
    { texture: 'page-b', frame: '3' },
    { texture: 'page-a', frame: '0' },
  ]
  expect(groupRaceAtlasFrames(frames)).toEqual([
    { texture: 'page-a', frame: '2' },
    { texture: 'page-a', frame: '0' },
    { texture: 'page-b', frame: '1' },
    { texture: 'page-b', frame: '3' },
  ])
})

it('checks the full tile against a rotated portrait camera, including partially visible corners', () => {
  const view = { centerX: 0, centerY: 0, width: 100, height: 600, zoom: 1, rotation: Math.PI / 4 }
  const visible = raceTileVisibility(view, 256)
  expect(visible(52, 52)).toBe(true)
  expect(visible(-308, 52)).toBe(false)
  expect(visible(212, 212)).toBe(true)
  expect(raceTileVisibility({ ...view, zoom: 2 }, 256)(212, 212)).toBe(false)
  expect(raceTileVisibility({ ...view, rotation: -Math.PI / 4 }, 256)(-308, 52)).toBe(true)
})


it('culls wide static bounds against both camera axes without losing edge strokes', () => {
  const view = { centerX: 0, centerY: 0, width: 100, height: 600, zoom: 1, rotation: Math.PI / 4 }
  const visible = raceBoundsVisibility(view)
  // These footprints are fully inside the camera's world AABB, but only one
  // crosses the narrow portrait in the camera's own coordinate system.
  expect(visible({ left: 170, right: 250, top: 160, bottom: 170 })).toBe(true)
  expect(visible({ left: -250, right: -170, top: 160, bottom: 170 })).toBe(false)
  expect(raceBoundsVisibility({ ...view, zoom: 2 })({ left: 170, right: 250, top: 160, bottom: 170 })).toBe(false)
  expect(raceBoundsVisibility({ ...view, rotation: -Math.PI / 4 })({ left: -250, right: -170, top: 160, bottom: 170 })).toBe(true)
  const edge = { left: 50.5, right: 90, top: -5, bottom: 5 }
  expect(raceBoundsVisibility({ ...view, rotation: 0 })(edge)).toBe(true)
  expect(raceBoundsVisibility({ ...view, rotation: 0 })({ ...edge, left: 52 })).toBe(false)
  expect(visible({ ...edge, left: Number.NaN })).toBe(true)
  expect(raceBoundsVisibility({ ...view, zoom: Number.NaN })(edge)).toBe(true)
})
