import { tileKeys } from './sceneryZoneRendererChunks'
import { roomAtlas, roomKey, type Subject } from '@/presentation/environments/kidsRoom/roomAtlas'
import type { RoomAction } from '@/presentation/environments/kidsRoom/roomActions'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { zoneChunkWindow } from '@/presentation/environments/zoneViewBounds'
import { RoomGeometry, roomBounds } from './roomGeometry'
import { ProjectedScenery } from './projectedScenery'
import type { ZoneScene } from './zoneRenderTypes'

const DEPTH = { toys: .22, train: .3, arm: .38, eyes: .16 }
function elevation(item: Subject): number {
  if (!('action' in item)) return DEPTH.toys
  if (item.action === 'express') return DEPTH.train
  return item.action === 'gantry' ? DEPTH.arm : DEPTH.eyes
}

function indexBoards(actions: readonly RoomAction[]) {
  const tiles = new Map<string, RoomAction[]>()
  for (const item of actions) {
    for (const id of tileKeys(zoneChunkWindow(roomBounds(item)))) {
      const current = tiles.get(id)
      if (current) current.push(item)
      else tiles.set(id, [item])
    }
  }
  return tiles
}

/** Index by swept bounds. A locomotive can enter view while the centre
 * of its section of track is several chunks beyond the camera. */
export function* prepareRoom(scene: ZoneScene, key: string, items: readonly ZoneItem[], actions: readonly RoomAction[], night: boolean) {
  const tiles = indexBoards(actions)
  const subjects = [...items, ...actions]
  const { plans, canvas } = yield* roomAtlas(subjects, night)
  const layer = new ProjectedScenery<Subject>(scene, key, canvas, item => {
    const plan = plans.get(roomKey(item))
    if (!plan) throw new Error('Unregistered room appearance')
    return new RoomGeometry(item, plan)
  }, elevation)
  let complete = false
  try {
    yield* layer.prepare(subjects)
    complete = true
  } finally {
    if (!complete) layer.destroy()
  }
  return {
    layer,
    bind(wanted: ReadonlySet<ZoneItem>, keys: Iterable<string>) {
      const nearby = new Set<Subject>(wanted)
      for (const id of keys) {
        const group = tiles.get(id)
        if (group) for (const item of group) nearby.add(item)
      }
      layer.bind(nearby)
    },
  }
}

export type RoomLayers = ReturnType<typeof prepareRoom> extends Generator<void, infer R> ? R : never
