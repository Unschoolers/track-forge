// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'
import { EMPTY_TERRAIN, paintTerrain } from '@/domain/terrain/terrainField'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import { createMeadowTerraces } from '@/phaser/rendering/meadowTerraces'
import type { ZoneMesh, ZoneScene } from '@/phaser/rendering/zoneRenderTypes'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { meadowTerraceSpans } from '@/presentation/environments/meadow/terraceRings'
import { ZONE_ROAD_CLEARANCE, zoneRoadLookup } from '@/presentation/environments/zonePlacementConstraints'
import * as terraceArt from '@/presentation/environments/meadow/terraceArt'

vi.mock('@/presentation/environments/meadow/terraceArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/meadow/terraceArt')>(),
  meadowTerraceArt: vi.fn(() => {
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

const aroundOrigin: WorldBounds = { left: -256, top: -256, right: 256, bottom: 256 }
const awayFromOrigin: WorldBounds = { left: 4096, top: 4096, right: 4608, bottom: 4608 }

afterEach(() => { vi.restoreAllMocks() })

describe('meadow terrace meshes', () => {
  it('does not allocate an atlas when the track has no hills', () => {
    const { scene, create } = sceneFixture()
    const flat = buildTrackGeometry({ ...createStarterTrack(asTrackId('flat-meadow'), 1), terrain: EMPTY_TERRAIN })

    expect(createMeadowTerraces(scene, flat, false)).toBeUndefined()
    expect(create).not.toHaveBeenCalled()
    expect(terraceArt.meadowTerraceArt).not.toHaveBeenCalled()
  })

  it('closes both rings and gives the upper ledge more parallax', () => {
    const { path } = geometryWithHills(true)
    const spans = meadowTerraceSpans(path)
    expect(spans).toEqual(meadowTerraceSpans(path))
    const rows = [...new Set(spans.map(span => span.top))]
    expect(rows).toHaveLength(2)
    const banks = rows.map(top => spans.filter(span => span.top === top))
    for (const bank of banks) {
      expect(bank[0]?.a).toBe(bank.at(-1)?.b)
      expect(bank.every(({ left, right }) => left >= 0 && left < right && right <= 1)).toBe(true)
    }
    const lifts = banks.map(bank => bank[0]?.a.lift ?? 0)
    expect(lifts[0]).toBeGreaterThan(0)
    expect(lifts[1]).toBeGreaterThan(lifts[0] ?? Infinity)
  })

  it('tapers the bank before the shoulder and omits gardens on the taper', () => {
    const original = createStarterTrack(asTrackId('climb'), 1)
    const { terrainSurface } = geometryWithHills(false).path
    const { path } = buildTrackGeometry(original)
    const nearRoad = { ...path, terrainSurface }
    const road = zoneRoadLookup(nearRoad)
    const spans = meadowTerraceSpans(nearRoad)
    const far = Math.max(...spans.map(s => s.a.lift))
    const taper = spans.filter(s => s.a.lift > 0 && s.a.lift < far)
    expect(taper.length).toBeGreaterThan(0)
    expect(taper.every(s => s.a.plant < 0 && !s.a.insect)).toBe(true)
    expect(spans.every(s => road(s.a).distance >= ZONE_ROAD_CLEARANCE)).toBe(true)
  })

  it('keeps active terrace meshes finite and their ordered indices in range', () => {
    const { scene, meshes } = sceneFixture()
    const renderer = createMeadowTerraces(scene, geometryWithHills(true), false)
    expect(renderer).toBeDefined()
    renderer?.updateWindow(aroundOrigin)
    renderer?.render(0, 0)

    expect(meshes.length).toBeGreaterThan(0)
    for (const { vertices, indices, mesh } of meshes) {
      expect(vertices.length % 4).toBe(0)
      expect(vertices.every(Number.isFinite)).toBe(true)
      expect(indices.length).toBeGreaterThan(0)
      expect(indices.length % 8).toBe(0)
      expect(indices.filter((_, i) => i % 4 === 3).every(page => page === 0)).toBe(true)
      expect(indices.every(index => Number.isInteger(index) && index >= 0 && index < vertices.length / 4)).toBe(true)
      expect(mesh.useOrderedIndices).toBe(true)
      expect(mesh.indicesOrdered).toBe(indices)
    }
    renderer?.destroy()
  })

  it('follows a rotating portrait camera at night inside a single resident window', () => {
    const { scene, meshes } = sceneFixture()
    const camera = scene.cameras.main
    camera.width = 120
    camera.height = 720
    camera.scrollX = 280
    camera.scrollY = -296
    const renderer = createMeadowTerraces(scene, geometryWithHills(true), true)
    renderer?.updateWindow({ left: -100, top: -400, right: 780, bottom: 520 })
    renderer?.render(1, 0)
    expect(meshes[0]?.visible).toBe(false)
    const rotation = Math.PI / 2
    renderer?.render(1, rotation)
    expect(meshes[0]?.visible).toBe(true)
    expect(meshes[0]?.indices.length).toBeGreaterThan(0)
    const still = meshes[0]?.vertices.slice()
    renderer?.render(2, rotation)
    expect(meshes[0]?.vertices).not.toEqual(still)
    renderer?.destroy()
  })

  it('keeps paused terraces still, moves them with time and camera, and reuses one atlas', () => {
    const { scene, meshes, create, remove } = sceneFixture()
    const renderer = createMeadowTerraces(scene, geometryWithHills(false), false)
    expect(renderer).toBeDefined()
    renderer?.updateWindow(aroundOrigin)
    renderer?.render(2, 0)
    const paused = meshes.map(({ vertices }) => [...vertices])
    renderer?.render(2, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).toEqual(paused)

    renderer?.render(3, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).not.toEqual(paused)
    const beforeCameraMove = meshes.map(({ vertices }) => [...vertices])
    scene.cameras.main.scrollX += 48
    renderer?.updateWindow(aroundOrigin)
    renderer?.render(3, 0)
    expect(meshes.map(({ vertices }) => [...vertices])).not.toEqual(beforeCameraMove)
    expect(create).toHaveBeenCalledOnce()

    renderer?.updateWindow(awayFromOrigin)
    renderer?.render(3, 0)
    expect(meshes.every(({ visible }) => !visible)).toBe(true)
    renderer?.destroy()
    expect(remove).toHaveBeenCalledOnce()
    expect(meshes.every(({ mesh }) => vi.mocked(mesh.destroy).mock.calls.length === 1)).toBe(true)
  })
})
