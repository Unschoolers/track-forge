import { expect, it } from 'vitest'
import type { ZoneCell, ZoneKind } from '@/domain/track/sceneryZones'
import { meadowHabitat } from '@/presentation/environments/meadowHabitat'

function cell(x: number, y: number, kind: ZoneKind = 'forest', seed = 73): ZoneCell {
  return { x, y, kind, seed, density: 100 }
}

function sampleGrid(kind: ZoneKind): ZoneCell[] {
  const side = 41
  return Array.from({ length: side ** 2 }, (_, index) =>
    cell(index % side - 20, Math.floor(index / side) - 20, kind))
}

function canopy(cell: ZoneCell, edge = false): string | undefined {
  return meadowHabitat(cell, edge)[0]?.feature
}

function hasShelf(cell: ZoneCell): boolean {
  return meadowHabitat(cell, false).some(({ feature }) => feature === 'outcrop')
}

it('makes contiguous birch, pine and broadleaf groves on a signed world grid', () => {
  const woodland = sampleGrid('forest')
  const species = woodland.map(tile => canopy(tile))

  expect(new Set(species)).toEqual(new Set(['birch', 'pine', 'tree']))
  const nearMatches = woodland.filter(tile => canopy(tile) === canopy({ ...tile, x: tile.x + 1 })).length
  const farMatches = woodland.filter(tile => canopy(tile) === canopy({ ...tile, x: tile.x + 13, y: tile.y - 11 })).length
  expect(nearMatches - farMatches).toBeGreaterThan(woodland.length * .25)
  const repainted = woodland.map(tile => canopy({ ...tile, seed: 74 }))
  expect(repainted).not.toEqual(species)
})

it('lets birches thrive on the edge and gives dark woods a taller conifer canopy', () => {
  const woodland = sampleGrid('forest')
  const dark = sampleGrid('dark-forest')
  expect(woodland.filter(tile => canopy(tile, true) === 'birch').length)
    .toBeGreaterThan(woodland.filter(tile => canopy(tile, false) === 'birch').length)
  expect(dark.filter(tile => canopy(tile) === 'pine').length)
    .toBeGreaterThan(woodland.filter(tile => canopy(tile) === 'pine').length)
  const forestPine = woodland.map(tile => meadowHabitat(tile, false)[0]).find(rule => rule?.feature === 'pine')
  const darkPine = dark.map(tile => meadowHabitat(tile, false)[0]).find(rule => rule?.feature === 'pine')
  expect(darkPine?.minSize).toBeGreaterThan(forestPine?.minSize ?? 0)
})

it('runs strata along a continuous bed with loose boulders and stones on both sides', () => {
  const rock = sampleGrid('rocky')
  const shelves = rock.filter(hasShelf)
  const slopeNeighbors = shelves.filter(tile => hasShelf({ ...tile, x: tile.x + 4, y: tile.y + 2 }))
  const crossNeighbors = shelves.filter(tile => hasShelf({ ...tile, x: tile.x - 2, y: tile.y + 4 }))

  expect(shelves.length).toBeGreaterThan(rock.length / 4)
  expect(shelves.length).toBeLessThan(rock.length * .8)
  expect(slopeNeighbors.length).toBeGreaterThan(crossNeighbors.length * 1.2)
  expect(rock.every(tile => {
    const features = meadowHabitat(tile, false).map(rule => rule.feature)
    return features.includes('stones') && features.includes('boulder')
  })).toBe(true)
})

it('supplies habitat rules only for Meadow woodland and rocky cells', () => {
  expect(meadowHabitat(cell(2, 3, 'spectators'), false)).toEqual([])
  expect(meadowHabitat(cell(2, 3, 'wetlands'), false)).toEqual([])
  expect(meadowHabitat(cell(2, 3, 'city-park'), false)).toEqual([])
})
