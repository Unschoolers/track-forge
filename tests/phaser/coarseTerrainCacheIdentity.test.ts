import { describe, expect, it } from 'vitest'
import { GROUND_TILE_SIZE } from '@/presentation/environments/groundTexture'
import { CoarseTerrainBitmapTiles, type BakeableBitmapTiles } from '@/presentation/environments/meadowBitmapTiles'

const tileSize = GROUND_TILE_SIZE
const view = { centerX: 0, centerY: 0, width: 320, height: 640, zoom: 1, rotation: 0 }

function source(contents: Readonly<Record<string, string | undefined>>): BakeableBitmapTiles {
  const tiles = Object.keys(contents).map(key => {
    const [x = 0, y = 0] = key.split(':').map(Number)
    return { x, y, variant: 0 }
  })
  const unused = (): never => { throw new Error('Identity lookup must not bake pixels') }
  return {
    all: () => tiles, visible: () => tiles, image: unused, bake: unused,
    tileContentKey: key => contents[key],
  }
}

describe('editor terrain cache identity', () => {
  it.each([1, 2])('reconciles factor-%i resident keys before selecting a replacement view', factor => {
    const unchanged = { '0:0': 'first', '1:0': 'second', '-1:0': 'distant' }
    const oldTiles = new CoarseTerrainBitmapTiles(source(unchanged), 24)
    const nextTiles = new CoarseTerrainBitmapTiles(source({ ...unchanged, '0:0': 'edited' }), 24)
    const zoom = factor === 1 ? 1 : 0.1
    const bounds = { left: -tileSize, top: 0, right: tileSize * 2, bottom: tileSize }
    const oldKeys = oldTiles.visible({ ...view, zoom }, bounds).map(tile => `${tile.x}:${tile.y}:${tile.worldSize}`)
    const distant = `-1:0:${tileSize * factor}`
    const edited = `0:0:${tileSize * factor}`
    expect(oldKeys).toContain(distant)
    expect(oldKeys).toContain(edited)
    expect(oldTiles.tileContentKey(distant)).toBeDefined()
    expect(nextTiles.tileContentKey(distant)).toBe(oldTiles.tileContentKey(distant))
    expect(nextTiles.tileContentKey(edited)).toBeDefined()
    expect(nextTiles.tileContentKey(edited)).not.toBe(oldTiles.tileContentKey(edited))
    nextTiles.visible({ ...view, zoom }, bounds)
    expect(nextTiles.tileContentKey(distant)).toBe(oldTiles.tileContentKey(distant))
  })

  it('does not retain a group when a source tile was removed or cannot identify its contents', () => {
    const key = `0:0:${tileSize * 2}`
    const original = new CoarseTerrainBitmapTiles(source({ '0:0': 'first', '1:0': 'second' }), 24)
    const removed = new CoarseTerrainBitmapTiles(source({ '0:0': 'first' }), 24)
    const unknown = new CoarseTerrainBitmapTiles(source({ '0:0': 'first', '1:0': undefined }), 24)
    expect(original.tileContentKey(key)).toBeDefined()
    expect(removed.tileContentKey(key)).not.toBe(original.tileContentKey(key))
    expect(unknown.tileContentKey(key)).toBeUndefined()
    expect(removed.tileContentKey(`9:9:${tileSize}`)).toBeUndefined()
  })
})
