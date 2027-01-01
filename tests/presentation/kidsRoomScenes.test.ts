import { describe, expect, it } from 'vitest'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import type { SceneryZones, ZoneCell } from '@/domain/track/sceneryZones'
import { planZoneChunks } from '@/phaser/rendering/sceneryZoneRendererChunks'
import { roomScenes } from '@/presentation/environments/kidsRoom/roomScenes'
import { ZONE_CHUNK_SIZE } from '@/presentation/environments/zoneViewBounds'
import { prepareSceneryZones } from '@/presentation/environments/zonePresentation'

const track = createStarterTrack(asTrackId('kids-room-scenes'), 1)
const geometry = buildTrackGeometry(track)

function cell(x: number, y: number, overrides: Partial<ZoneCell> = {}): ZoneCell {
  return { x, y, kind: 'kids-cozy', density: 100, seed: 1, ...overrides }
}

function sceneSignature(zones: SceneryZones, key = '0:0'): string | undefined {
  return roomScenes(zones, geometry)().get(key)?.signature
}

describe('Kids’ Room scene tiles', () => {
  it('keeps a painted room tile when placement has no toy items', () => {
    const scenes = roomScenes([cell(1, 1)], geometry)
    const chunks = planZoneChunks([], undefined, undefined, scenes)

    expect([...chunks.keys()]).toEqual(['0:0'])
    expect(chunks.get('0:0')?.items).toEqual([])
    expect(chunks.get('0:0')?.scene?.bounds).toEqual({ left: 0, top: 0, right: ZONE_CHUNK_SIZE, bottom: ZONE_CHUNK_SIZE })
  })

  it('filters the active view and retains negative chunk coordinates', () => {
    const scenes = roomScenes([cell(-9, -9), cell(-1, -1), cell(0, 0)], geometry)
    const visible = scenes({ left: -300, top: -300, right: -1, bottom: -1 })

    expect([...visible.keys()]).toEqual(['-2:-2', '-1:-1'])
    expect([...scenes().keys()]).toEqual(['-2:-2', '-1:-1', '0:0'])
  })

  it('honors allowed scene tiles while planning chunks', () => {
    const scenes = roomScenes([cell(1, 1), cell(10, 1)], geometry)
    const allowed = new Map([['1:0', 2]])
    const chunks = planZoneChunks([], undefined, allowed, scenes)

    expect([...chunks.keys()]).toEqual(['1:0'])
    expect(chunks.get('1:0')?.scene).toBeDefined()
  })

  it('invalidates seam neighbors but ignores edits outside the tile neighborhood', () => {
    const base = [cell(7, 3)]
    const original = sceneSignature(base)
    const neighbor = sceneSignature([...base, cell(8, 3, { density: 42 })])
    const distant = sceneSignature([...base, cell(30, 3, { kind: 'kids-bricks' })])

    expect(neighbor).not.toBe(original)
    expect(distant).toBe(original)
    expect(sceneSignature([...base, cell(8, 3, { density: 42 })], '1:0')).not.toBe(sceneSignature([cell(8, 3)], '1:0'))
  })

  it('attaches scenes only to active Kids’ Room scenery', () => {
    const zones = [cell(1, 1)]
    const kidsRoom = prepareSceneryZones({ ...track, environmentId: 'kids-room' }, geometry, zones)
    const meadow = prepareSceneryZones({ ...track, environmentId: 'grass' }, geometry, zones)

    expect(kidsRoom?.scenes).toBeDefined()
    expect(meadow?.scenes).toBeUndefined()
    expect(prepareSceneryZones({ ...track, environmentId: 'kids-room' }, geometry, [])).toBeUndefined()
  })
})

describe('Room-scale layouts', () => {
  const empty = buildTrackGeometry({ points: [], terrain: { cellSize: 32, cells: [] } })

  function fill(kind: ZoneCell['kind']) {
    const zones = Array.from({ length: 72 * 48 }, (_, i) => cell(i % 72 - 36, Math.floor(i / 72) - 24, { kind }))
    return prepareSceneryZones({ environmentId: 'kids-room', trees: [], scenery: [] }, empty, zones)
  }

  it('leaves the rail siding and crane clear of loose bricks and toys', () => {
    const depots = fill('kids-toys')?.all()
    const buildings = fill('kids-bricks')?.all()
    expect(new Set(depots?.map(item => item.feature))).toEqual(new Set(['toy-depot']))
    expect(new Set(buildings?.map(item => item.feature))).toEqual(new Set(['brick-tower']))
    expect(buildings?.some(item => item.size > 200)).toBe(true)
    expect(buildings?.some(item => item.x < 0 && item.y < 0)).toBe(true)
  })

  it('keeps one continuous space under the bed and preserves a small brush footprint', () => {
    const room = fill('kids-bedtime')
    expect(room?.scenes?.().size).toBeGreaterThan(0)
    expect(room?.all().some(item => item.feature === 'bed-frame')).toBe(false)
    const small = prepareSceneryZones({ environmentId: 'kids-room', trees: [], scenery: [] }, empty, [cell(6, 6, { kind: 'kids-bedtime' })])
    expect(small?.all().map(item => item.feature)).toContain('bed-frame')
  })
})
