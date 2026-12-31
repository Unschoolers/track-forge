import { expect, it, vi } from 'vitest'
import { ProjectedGeometry } from '@/phaser/rendering/projectedGeometry'
import { ProjectedScenery } from '@/phaser/rendering/projectedScenery'
import type { ZoneScene } from '@/phaser/rendering/zoneRenderTypes'
import type { ZoneItem } from '@/presentation/environments/zoneItem'

class Panel extends ProjectedGeometry {
  readonly x = 0
  readonly y = 0
  readonly scale = 1
  private readonly start = this.quad({ u: 0, v: 0, w: 1, h: 1 })

  constructor(private readonly attached: boolean) { super() }
  override get reusable(): boolean { return !this.attached }
  footprint() { return { left: -1, top: -1, right: 1, bottom: 1 } }
  project(x: number, y: number, time: number) {
    this.begin()
    this.panel(this.start, x + time, y, 1)
    this.finish()
  }
}

it('reprojects a returning panel, rebuilds attached fixtures and destroys every retired mesh', () => {
  const camera = { width: 200, height: 100, scrollX: 0, scrollY: 0, zoom: 1 }
  const destroy = vi.fn()
  const scene: ZoneScene = {
    renderer: { type: 2 }, cameras: { main: camera },
    textures: { create: () => ({ add: () => ({ setTrim: vi.fn() }) }), remove: vi.fn() },
    add: {
      image: () => { throw new Error('Unexpected sprite') },
      mesh2d: () => ({
        visible: true, useOrderedIndices: false, indicesOrdered: null,
        setScale: vi.fn(), setRotation: vi.fn(), setDepth: vi.fn(), setVisible: vi.fn(), destroy,
      }),
    },
  }
  const item: ZoneItem = { x: 0, y: 0, size: 100, angle: 0, kind: 'forest', feature: 'tree', phase: 0, variant: 0 }
  const fixture = { ...item, x: 20 }
  const panel = new Panel(false)
  const build = vi.fn((source: ZoneItem) => source === fixture ? new Panel(true) : panel)
  const layer = new ProjectedScenery(scene, 'panel', { width: 4, height: 4 } as HTMLCanvasElement, build, () => 0)
  const wanted = new Set([item, fixture])
  layer.bind(wanted)
  layer.bind(new Set())
  expect(destroy).toHaveBeenCalledTimes(2)
  camera.scrollX = 80
  layer.bind(wanted)
  layer.update(30)
  expect(build.mock.calls.map(([source]) => source)).toEqual([item, fixture, fixture])
  expect(panel.vertices[0]).toBe(209)
  layer.destroy()
  expect(destroy).toHaveBeenCalledTimes(4)
})

it('prepares geometry without display objects and reuses detached mesh shells in creation order', () => {
  const display: object[] = []
  const textures = { create: () => ({ add: () => ({ setTrim: vi.fn() }) }), remove: vi.fn() }
  const destroy = vi.fn()
  const scene: ZoneScene = {
    renderer: { type: 2 }, cameras: { main: { width: 200, height: 100, scrollX: 0, scrollY: 0, zoom: 1 } }, textures,
    add: {
      image: () => { throw new Error('Unexpected sprite') },
      mesh2d: vi.fn((x: number, y: number, _key: string, vertices: number[], indices: number[]) => {
        const mesh = {
          x, y, vertices, indices, visible: true, useOrderedIndices: false, indicesOrdered: null as number[] | null,
          setScale: vi.fn(), setRotation: vi.fn(), setDepth: vi.fn(),
          setPosition(a: number, b: number) { this.x = a; this.y = b },
          setVisible(visible: boolean) { this.visible = visible },
          removeFromDisplayList() { display.splice(display.indexOf(this), 1) },
          addToDisplayList() { display.push(this) },
          destroy,
        }
        display.push(mesh)
        return mesh
      }),
    },
  }
  const first: ZoneItem = { x: 0, y: 0, size: 100, angle: 0, kind: 'forest', feature: 'tree', phase: 0, variant: 0 }
  const second = { ...first, x: 20 }
  const third = { ...first, x: 80 }
  const build = vi.fn((_source: ZoneItem) => new Panel(false))
  const layer = new ProjectedScenery(scene, 'panel', { width: 4, height: 4 } as HTMLCanvasElement, build, () => 0)
  expect([...layer.prepare([first, second, third])]).toHaveLength(3)
  expect(scene.add.mesh2d).not.toHaveBeenCalled()
  layer.bind(new Set([first, second]))
  expect(build).toHaveBeenCalledTimes(3)
  const [firstMesh, secondMesh] = display
  layer.bind(new Set([second, third]))
  expect(display).toEqual([secondMesh, firstMesh])
  expect(scene.add.mesh2d).toHaveBeenCalledTimes(2)
  expect(build).toHaveBeenCalledTimes(3)
  expect(destroy).not.toHaveBeenCalled()
  layer.bind(new Set())
  expect(display).toEqual([])
  layer.destroy()
  expect(destroy).toHaveBeenCalledTimes(2)
  expect(textures.remove).toHaveBeenCalledWith('panel')
})
