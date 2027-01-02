import { describe, expect, it } from 'vitest'
import { constrainArenaPosition, createPartyArena, isArenaPosition, partyLayout } from '@/domain/party/arena'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { ZONE_CELL_SIZE, zoneCellKey, zoneKindsForEnvironment } from '@/domain/track/sceneryZones'
import { decodeTexturePaint } from '@/domain/track/texturePaintCodec'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { validateTrack } from '@/domain/track/trackValidation'
import { requireFixture } from '../fixtures/requireFixture'

describe('seeded party arenas', () => {
  it('generates the same ready flat course on every client and grows with the roster', () => {
    const geometry = new TrackGeometryService()
    let area = 0
    for (let players = 2; players <= 8; players++) {
      const arena = createPartyArena(0, players)
      const { track, ...layout } = arena
      expect(createPartyArena(0, players)).toEqual(arena)
      expect(layout).toEqual(partyLayout(0, players))
      const { path } = geometry.get(track)
      expect(validateTrack(track, path.totalLength, path).ready).toBe(true)
      const { left, right, top, bottom } = arena.bounds
      const next = (right - left) * (bottom - top)
      expect(next).toBeGreaterThan(area)
      area = next
      expect(new Set(arena.spawns.map(spawn => `${spawn.x}:${spawn.y}`)).size).toBe(players)
      expect(arena.spawns.every(spawn => isArenaPosition(arena, spawn))).toBe(true)
      expect(path.points.every(point => isArenaPosition(arena, point))).toBe(true)
    }
  })

  it('projects unique zones and decodable texture chunks into the active theme', () => {
    const themes = new Set<string>()
    for (let seed = 0; seed < 35; seed++) {
      const { track, islands } = createPartyArena(seed, 2 + seed % 7)
      themes.add(requireFixture(track.environmentId))
      const zones = activeSceneryZones(track)
      const kinds = zoneKindsForEnvironment(track.environmentId)
      const styles = new Map(zones.map(c => [zoneCellKey(c.x, c.y), c.kind]))
      const centers = islands.map(lot => {
        const x = (lot.left + lot.right) / 2 / ZONE_CELL_SIZE
        const y = (lot.top + lot.bottom) / 2 / ZONE_CELL_SIZE
        return requireFixture(styles.get(zoneCellKey(x, y)))
      })
      expect(new Set(centers).size).toBeGreaterThanOrEqual(4)
      expect(zones.every(cell => kinds.includes(cell.kind))).toBe(true)
      expect(styles.size).toBe(zones.length)
      const paint = activeTexturePaint(track)
      expect(paint.length).toBeGreaterThan(0)
      expect(decodeTexturePaint(paint)).toEqual(paint)
    }
    expect(themes).toEqual(new Set(['grass', 'cityscape', 'desert', 'kids-room']))
  })

  it('rejects invalid seeds and impossible rosters', () => {
    for (const seed of [-1, 2 ** 32, NaN]) expect(() => createPartyArena(seed, 2)).toThrow()
    for (const count of [1, 2.25, 9]) expect(() => createPartyArena(0, count)).toThrow()
  })

  it.each([2, 3, 4, 5, 6, 7, 8])('keeps all zone centers open and clear of the outer street with %i drivers', players => {
    for (let seed = 0; seed < 100; seed++) {
      const layout = partyLayout(seed, players)
      const { right, bottom } = layout.bounds
      expect(layout.islands).toHaveLength(players <= 6 ? 4 : players - 2)
      for (const lot of layout.islands) {
        expect(Math.max(Math.abs(lot.left), Math.abs(lot.right))).toBeLessThan(right - 96)
        expect(Math.max(Math.abs(lot.top), Math.abs(lot.bottom))).toBeLessThan(bottom - 96)
        const x = (lot.left + lot.right) / 2
        const y = (lot.top + lot.bottom) / 2
        const points = [{ x, y }, { x: lot.left + 1, y }, { x, y: lot.bottom - 1 }]
        expect(points.every(point => isArenaPosition(layout, point) && constrainArenaPosition(layout, point) === point)).toBe(true)
      }
    }
  })

  it('clamps only the outer edges and keeps the other axis free to slide', () => {
    const layout = partyLayout(0xffffffff, 2)
    const { left, top, right, bottom } = layout.bounds
    for (const x of [left, right]) {
      for (const y of [top, bottom]) {
        const corner = { x, y }
        expect(isArenaPosition(layout, corner)).toBe(true)
        expect(isArenaPosition(layout, { x: x * 2, y })).toBe(false)
        expect(isArenaPosition(layout, { x, y: y * 2 })).toBe(false)
        expect(constrainArenaPosition(layout, { x: x * 2, y: y * 2 })).toEqual(corner)
        expect(constrainArenaPosition(layout, { x: x * 2, y: 20 })).toEqual({ x, y: 20 })
        expect(constrainArenaPosition(layout, { x: 20, y: y * 2 })).toEqual({ x: 20, y })
      }
    }
    expect(isArenaPosition(layout, { x: NaN, y: 0 })).toBe(false)
    expect(isArenaPosition(layout, { x: 0, y: Infinity })).toBe(false)
  })
})
