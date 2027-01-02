import { describe, expect, it } from 'vitest'
import { constrainArenaPosition, createPartyArena, isArenaPosition, partyLayout } from '@/domain/party/arena'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { zoneCellKey, zoneKindsForEnvironment } from '@/domain/track/sceneryZones'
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
      const { track } = createPartyArena(seed, 2 + seed % 7)
      themes.add(requireFixture(track.environmentId))
      const zones = activeSceneryZones(track)
      const kinds = zoneKindsForEnvironment(track.environmentId)
      expect(zones.length).toBeGreaterThan(0)
      expect(zones.every(cell => kinds.includes(cell.kind))).toBe(true)
      expect(new Set(zones.map(c => zoneCellKey(c.x, c.y))).size).toBe(zones.length)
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

  it('keeps the open street connected around solid cores across seeds and player counts', () => {
    for (let seed = 0; seed < 100; seed++) {
      const layout = partyLayout(seed, 2 + seed % 7)
      const { right, bottom } = layout.bounds
      for (const lot of layout.islands) {
        expect(Math.max(Math.abs(lot.left), Math.abs(lot.right))).toBeLessThan(right - 96)
        expect(Math.max(Math.abs(lot.top), Math.abs(lot.bottom))).toBeLessThan(bottom - 96)
      }
    }
  })

  it('slides along a wall, stops a crossing, permits backing away and clamps outer bounds', () => {
    const layout = partyLayout(0xffffffff, 2)
    const { left, top, right, bottom } = requireFixture(layout.islands[0])
    const y = (top + bottom) / 2
    const start = { x: left - 1, y }
    const hit = constrainArenaPosition(layout, start, { x: right + 1, y: y + 1 })
    expect(hit).toEqual({ x: left, y: y + 1 })
    expect(isArenaPosition(layout, hit)).toBe(true)
    expect(isArenaPosition(layout, { x: left + 1, y })).toBe(false)
    expect(isArenaPosition(layout, { x: NaN, y })).toBe(false)
    expect(constrainArenaPosition(layout, hit, start)).toEqual(start)
    const corner = { x: layout.bounds.left, y: layout.bounds.top }
    expect(constrainArenaPosition(layout, corner, { x: -1e4, y: -1e4 })).toEqual(corner)
  })
})
