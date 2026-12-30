import { describe, expect, it } from 'vitest'
import { RoomGeometry, roomBounds } from '@/phaser/rendering/roomGeometry'
import { planRoomAtlas, roomKey, type Subject } from '@/presentation/environments/kidsRoom/roomAtlas'
import type { RoomAction } from '@/presentation/environments/kidsRoom/roomActions'
import type { ZoneItem } from '@/presentation/environments/zoneItem'

const features = [
  ['kids-laundry', 'wash-station'], ['kids-cozy', 'blanket-fort'], ['kids-bricks', 'brick-tower'],
  ['kids-crafts', 'art-pad'], ['kids-toys', 'toy-depot'], ['kids-bedtime', 'bed-frame'], ['spectators', 'toy-stand'],
] as const satisfies readonly (readonly [ZoneItem['kind'], ZoneItem['feature']])[]

function board(action: RoomAction['action'], length: number): RoomAction {
  return { x: 0, y: 0, phase: 0, angle: 0, action, length }
}

function catalogue(): Subject[] {
  const items = features.flatMap(([kind, feature]) =>
    Array.from({ length: 4 }, (_, variant) => ({ x: 0, y: 0, size: 100, kind, feature, angle: 0, phase: 0, variant })))
  return [...items, board('express', 420), board('express', 215), board('gantry', 1.5), board('eyes', 1), board('sketch', 1.25)]
}

function geometry(item: Subject, night: boolean) {
  const plan = planRoomAtlas([item], night).plans.get(roomKey(item))
  if (!plan) throw new Error('Missing room plan')
  return new RoomGeometry(item, plan)
}

function pose(mesh: RoomGeometry, time: number, x = 0) {
  mesh.project(x, 0, time)
  return mesh.indices.map((i, offset) => offset % 4 === 3 ? i : mesh.vertices.slice(i * 4, i * 4 + 4))
}

describe('Kids’ Room race artwork', () => {
  it.each([true, false])('shares one bounded atlas across all seven zones and both train lengths, night %s', night => {
    const items = catalogue()
    const { page, plans } = planRoomAtlas([...items, ...items], night)
    expect(plans.size).toBe(items.length)
    expect(Math.max(page.width, page.height)).toBeLessThanOrEqual(2048)
    expect(page.cells.filter(cell => cell.art.key === 'motor')).toHaveLength(1)
    expect(page.cells.some(cell => cell.art.key === 'headlight')).toBe(night)
    const short = plans.get('express'), long = plans.get('long')
    if (!short || !long) throw new Error('Missing train plans')
    expect(long.panels.length).toBe(short.panels.length + 1)
  })

  it.each(catalogue())('updates $feature $variant $action $length from absolute time with reusable geometry', item => {
    const mesh = geometry(item, true)
    const { vertices, indices } = mesh
    const start = pose(mesh, 0)
    expect(start.length).toBeGreaterThan(0)
    const cycle = [423, 1180, 3700].map(time => pose(mesh, time))
    expect(cycle).not.toEqual([start, start, start])
    expect(pose(mesh, 0, 300)).not.toEqual(start)
    expect(pose(mesh, 0)).toEqual(start)
    expect(vertices.every(Number.isFinite)).toBe(true)
    expect(mesh.vertices).toBe(vertices)
    expect(mesh.indices).toBe(indices)
  })

  it('keeps both ends of the longest train run inside the visibility bounds', () => {
    const train = board('express', 960)
    const mesh = geometry(train, true)
    const bounds = roomBounds(train)
    const sample = (t: number) => {
      mesh.project(0, 0, t)
      return mesh.vertices.filter((_, index) => index % 4 === 0)
    }
    const east = Math.max(...sample(5900)), west = Math.min(...sample(17700))
    expect(east).toBeGreaterThan(460)
    expect(east).toBeLessThanOrEqual(bounds.right)
    expect(west).toBeLessThan(-460)
    expect(west).toBeGreaterThanOrEqual(bounds.left)
  })
})
