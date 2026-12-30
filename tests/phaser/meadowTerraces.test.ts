// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { TerraceMotion } from '@/phaser/rendering/terraceMotion'
import { DESERT_FRAMES } from '@/presentation/environments/desert/terraceArt'
import { createTerrainTerraces } from '@/phaser/rendering/terrainTerraces'
import { TerrainElevation, terrainParallax } from '@/phaser/rendering/terrainElevation'
import type { ZoneMesh, ZoneScene } from '@/phaser/rendering/zoneRenderTypes'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { roadCuts } from '@/presentation/environments/roadCuts'
import { terrainTerraceSpans } from '@/presentation/environments/terraceRings'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'
import { CITY_FRAMES } from '@/presentation/environments/cityscape/terraceArt'
import { ROOM_FRAMES } from '@/presentation/environments/kidsRoom/terraceArt'
import { TERRACE_SHEET } from '@/presentation/environments/terraceBrush'
import * as terraceArt from '@/presentation/environments/terraceAtlas'

const environments = ['grass', 'desert', 'cityscape', 'kids-room'] as const satisfies readonly TrackEnvironmentId[]
const conditions = environments.flatMap(environment => [
  { environment, night: false },
  { environment, night: true },
])

vi.mock('@/presentation/environments/terraceAtlas', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/terraceAtlas')>(),
  terrainTerraceArt: vi.fn(() => {
    const canvas = document.createElement('canvas')
    canvas.width = 336
    canvas.height = 144
    return canvas
  }),
}))

interface MeshRecord {
  readonly vertices: number[]
  readonly indices: number[]
  readonly mesh: ZoneMesh
  visible: boolean
}

function geometryWithHills(upper: boolean): TrackGeometry {
  const track = createStarterTrack(asTrackId('meadow-terraces'), 1)
  const lower = paintTerrain(EMPTY_TERRAIN, Array.from({ length: 16 }, (_, index) => ({
    column: index % 4, row: Math.floor(index / 4),
  })), 'hill')
  const terrain = upper
    ? paintTerrain(lower, [
      { column: 1, row: 1 }, { column: 2, row: 1 },
      { column: 1, row: 2 }, { column: 2, row: 2 },
    ], 'hill2')
    : lower
  return buildTrackGeometry({ ...track, terrain, points: track.points.map(point => ({ ...point, x: point.x + 420 })) })
}

function sceneFixture() {
  const meshes: MeshRecord[] = []
  const create = vi.fn(() => ({ add: () => ({ setTrim: vi.fn() }) }))
  const remove = vi.fn()
  const scene: ZoneScene = {
    renderer: { type: 2 },
    cameras: { main: { scrollX: -128, scrollY: -128, width: 256, height: 256, zoom: 1 } },
    add: {
      image: () => { throw new Error('Terrace renderer should use meshes') },
      mesh2d: (_x, _y, _key, vertices, indices) => {
        const record: MeshRecord = {
          vertices,
          indices,
          visible: true,
          mesh: {
            get visible() { return record.visible },
            indicesOrdered: null,
            useOrderedIndices: false,
            setScale: () => undefined,
            setRotation: () => undefined,
            setDepth: () => undefined,
            setVisible: visible => { record.visible = visible },
            destroy: vi.fn(),
          },
        }
        meshes.push(record)
        return record.mesh
      },
    },
    textures: { create, remove },
  }
  return { scene, meshes, create, remove }
}

// Match the top-left UV of a detail, excluding the two strips on the same sheet.
function spriteQuads(vertices: number[], frame: number) {
  const { inset, step, width, details, height } = TERRACE_SHEET
  const u = (inset + frame * step) / width
  const v = 1 - details / height
  const quads = []
  for (let i = 0; i < vertices.length; i += 16) {
    if (vertices[i + 2] !== u || vertices[i + 3] !== v) continue
    const x = (Number(vertices[i]) + Number(vertices[i + 12])) / 2
    const y = (Number(vertices[i + 1]) + Number(vertices[i + 13])) / 2
    quads.push({ x, y, corners: vertices.slice(i, i + 16) })
  }
  return quads
}

function containsCliffVertex(mesh: MeshRecord, x: number, y: number) {
  const top = 1 - TERRACE_SHEET.outcrop / TERRACE_SHEET.height
  const { vertices, indices } = mesh
  for (let i = 0; i < indices.length * 2; i += 8) {
    if (vertices[i + 3] === top && vertices[i] === x && vertices[i + 1] === y) return true
  }
  return false
}

const aroundOrigin: WorldBounds = { left: -256, top: -256, right: 256, bottom: 256 }
const awayFromOrigin: WorldBounds = { left: 4096, top: 4096, right: 4608, bottom: 4608 }
const geometry = geometryWithHills(true)

afterEach(() => { vi.restoreAllMocks() })
beforeEach(() => { vi.clearAllMocks() })

describe('terrain terrace meshes', () => {
  it.each([
    ['cityscape', CITY_FRAMES.vent, CITY_FRAMES.fan],
    ['desert', DESERT_FRAMES.cactus, DESERT_FRAMES.cactus],
    ['kids-room', ROOM_FRAMES.base, ROOM_FRAMES.pinwheel],
  ] as const)('%s details stay mounted on projected crests through camera turns', (environment, base, detail) => {
    const { scene, meshes } = sceneFixture()
    const elevation = new TerrainElevation(geometry.path)
    const renderer = createTerrainTerraces(scene, geometry, false, environment, elevation)
    const crests = terrainTerraceSpans(geometry.path, environment)
      .filter(({ a }) => a.mounted).map(({ a }) => elevation.anchor(a.crestX, a.crestY))
      .filter(crest => crest.raised)
    const camera = scene.cameras.main
    renderer?.updateWindow(aroundOrigin)
    const vertices = meshes[0]?.vertices
    if (!vertices) throw new Error('Missing terrain mesh')
    for (const scrollX of [-128, -80]) {
      camera.scrollX = scrollX
      renderer?.render(0, 0)
      for (const crest of crests) crest.project(scrollX + camera.width / 2, camera.scrollY + camera.height / 2)
      const bases = spriteQuads(vertices, base)
      expect(bases.some(({ x, y }) => crests.some(crest => Math.hypot(x - crest.x, y - crest.y) < .001))).toBe(true)
    }
    const before = spriteQuads(vertices, detail)
    expect(before.length).toBeGreaterThan(0)
    renderer?.render(1, 0)
    const after = spriteQuads(vertices, detail)
    if (environment === 'desert') expect(after).toEqual(before)
    else expect(after).not.toEqual(before)
    renderer?.destroy()
  })

  it.each(environments)('%s emits the same rim as the surface on roadside and isolated cliffs', environment => {
    const terrain = paintTerrain(EMPTY_TERRAIN, Array.from({ length: 320 }, (_, i) => ({
      column: 2 + i % 10, row: Math.floor(i / 10) - 16,
    })), 'hill2')
    const course = buildTrackGeometry({
      routeKind: 'point-to-point', terrain,
      points: [{ x: 0, y: -640, surface: 'street' }, { x: 0, y: 640, surface: 'street' }],
    })
    const { scene, meshes } = sceneFixture()
    const field = new TerrainElevation(course.path)
    const layer = createTerrainTerraces(scene, course, false, environment, field)
    const wall = roadCuts(course.path, environment).find(({ a }) => a.width >= 48 && Math.abs(a.y) < 120)
    const island = terrainTerraceSpans(course.path, environment).find(({ a }) => a.cliff > 0 && Math.abs(a.y) < 120)
    const mesh = meshes[0]
    if (!mesh || !wall || !island) throw new Error('Missing direct drop')
    const camera = scene.cameras.main
    camera.width = 960
    camera.scrollX = -480
    layer?.updateWindow({ ...aroundOrigin, right: 600 })
    for (const centerY of [-60, 60]) {
      camera.scrollY = centerY - camera.height / 2
      layer?.render(2, .08)
      for (const { a } of [wall, island]) {
        const crest = field.anchor(a.crestX, a.crestY)
        crest.project(0, centerY)
        expect(crest.raised).toBe(true)
        expect(containsCliffVertex(mesh, crest.x, crest.y)).toBe(true)
      }
    }
    layer?.destroy()
  })

  it.each(environments)('%s creates deterministic closed spans for both hill levels', environment => {
    const spans = terrainTerraceSpans(geometry.path, environment)
    expect(spans).toEqual(terrainTerraceSpans(geometry.path, environment))
    const levels = [false, true].map(upper => spans.filter(span => span.a.upper === upper))
    expect(levels.every(level => level.length > 0)).toBe(true)
    for (const level of levels) {
      if (environment !== 'grass') {
        expect(level.some(span => span.a.mounted)).toBe(true)
        expect(level.some(span => span.a.flying)).toBe(true)
      }
      expect(level[0]?.a).toBe(level.at(-1)?.b)
      expect(level.every(({ left, right }) => left >= 0 && left < right && right <= 1)).toBe(true)
    }
    const lifts = levels.map(level => level[0]?.a.lift ?? 0)
    expect(lifts[0]).toBeGreaterThan(0)
    expect(lifts[1]).toBeGreaterThan(lifts[0] ?? Infinity)
  })

  it.each(environments)('%s keeps moving details outside the road taper', environment => {
    const original = createStarterTrack(asTrackId('climb'), 1)
    const { terrainSurface } = geometryWithHills(false).path
    const { path } = buildTrackGeometry(original)
    const nearRoad = { ...path, terrainSurface }
    const road = zoneRoadLookup(nearRoad)
    const spans = terrainTerraceSpans(nearRoad, environment)
    const far = Math.max(...spans.map(span => span.a.lift))
    const taper = spans.filter(span => span.a.lift > 0 && span.a.lift < far)
    expect(taper.length).toBeGreaterThan(0)
    expect(taper.every(span => span.a.plant < 0 && !span.a.mounted && !span.a.flying)).toBe(true)
    expect(spans.every(span => road(span.a).distance >= ZONE_ROAD_CLEARANCE)).toBe(true)
    if (environment !== 'grass') {
      const flights = spans.filter(span => span.a.flying)
      expect(flights.every(span => road(span.a).distance >= ZONE_ROAD_CLEARANCE + 108)).toBe(true)
    }
  })

  it.each(conditions)('$environment $night creates valid UVs and responds to camera and time', ({ environment, night }) => {
    const { scene, meshes, create, remove } = sceneFixture()
    const renderer = createTerrainTerraces(scene, geometry, night, environment)
    expect(renderer).toBeDefined()
    renderer?.updateWindow(aroundOrigin)
    renderer?.render(2, 0)

    expect(meshes).toHaveLength(1)
    for (const { vertices, indices, mesh } of meshes) {
      expect(vertices.length % 4).toBe(0)
      expect(vertices.every(Number.isFinite)).toBe(true)
      expect(vertices.filter((_, index) => index % 4 >= 2).every(value => value >= 0 && value <= 1)).toBe(true)
      expect(indices.length).toBeGreaterThan(0)
      expect(indices.length % 8).toBe(0)
      expect(indices.filter((_, index) => index % 4 === 3).every(page => page === 0)).toBe(true)
      expect(indices.every(index => Number.isInteger(index) && index >= 0 && index < vertices.length / 4)).toBe(true)
      expect(mesh.useOrderedIndices).toBe(true)
      expect(mesh.indicesOrdered).toBe(indices)
    }

    const paused = meshes.map(({ vertices }) => [...vertices])
    renderer?.render(2, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).toEqual(paused)
    scene.cameras.main.scrollX += 48
    renderer?.updateWindow(aroundOrigin)
    renderer?.render(2, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).not.toEqual(paused)
    const movedCamera = meshes.map(({ vertices }) => [...vertices])
    renderer?.render(3, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).not.toEqual(movedCamera)
    expect(create).toHaveBeenCalledOnce()
    expect(terraceArt.terrainTerraceArt).toHaveBeenCalledWith(environment, night)

    renderer?.updateWindow(awayFromOrigin)
    renderer?.render(3, 0)
    expect(meshes.every(({ visible }) => !visible)).toBe(true)
    renderer?.destroy()
    expect(remove).toHaveBeenCalledOnce()
    expect(meshes.every(({ mesh }) => vi.mocked(mesh.destroy).mock.calls.length === 1)).toBe(true)
  })

  it.each(conditions)('$environment $night follows a rotating portrait camera in one resident window', ({ environment, night }) => {
    const { scene, meshes } = sceneFixture()
    const camera = scene.cameras.main
    camera.width = 120
    camera.height = 720
    camera.scrollX = 280
    camera.scrollY = -296
    const renderer = createTerrainTerraces(scene, geometry, night, environment)
    renderer?.updateWindow({ left: -100, top: -400, right: 780, bottom: 520 })
    renderer?.render(1, 0)
    expect(meshes[0]?.visible).toBe(false)
    renderer?.render(1, Math.PI / 2)
    expect(meshes[0]?.visible).toBe(true)
    expect(meshes[0]?.indices.length).toBeGreaterThan(0)
    const still = meshes[0]?.vertices.slice()
    renderer?.render(2, Math.PI / 2)
    expect(meshes[0]?.vertices).not.toEqual(still)
    renderer?.destroy()
  })

  it.each(conditions)('$environment $night does not allocate an atlas without hills', ({ environment, night }) => {
    const { scene, create } = sceneFixture()
    const flat = buildTrackGeometry({ ...createStarterTrack(asTrackId('flat-terrain'), 1), terrain: EMPTY_TERRAIN })

    expect(createTerrainTerraces(scene, flat, night, environment)).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(terraceArt.terrainTerraceArt).not.toHaveBeenCalled()
  })
})

it.each([.9, 1.1])('roots desert plants at reach %s while keeping parallax and rolling tumbleweed', reach => {
  const sprite = vi.fn()
  const brush = new TerraceMotion({ sprite, parallax: terrainParallax(128, 128) }, 'desert', false)
  const sample = terrainTerraceSpans(geometryWithHills(true).path, 'desert')[0]
  if (!sample) throw new Error('Missing desert bank')
  const anchor = { ...sample.a, index: 4, reach, upper: false, phase: 0, wind: 0 }
  brush.detail(anchor, 0, 0, 0)
  brush.detail(anchor, 0, 0, 1)
  brush.detail(anchor, 100, 0, 1)
  const [start, later, moved] = sprite.mock.calls
  expect(start?.[0]).toBe(reach > 1 ? DESERT_FRAMES.cactus : DESERT_FRAMES.yucca)
  expect(later).toEqual(start)
  expect(moved?.[1]).not.toBe(start?.[1])
  expect(moved?.[4]).toBe(start?.[4])
  const tumbleweed = { ...anchor, index: 8 }
  brush.detail(tumbleweed, 0, 0, 0)
  brush.detail(tumbleweed, 0, 0, 1)
  expect(sprite.mock.calls[3]?.[0]).toBe(DESERT_FRAMES.tumble)
  expect(sprite.mock.calls[4]?.[4]).not.toBe(sprite.mock.calls[3]?.[4])
})
