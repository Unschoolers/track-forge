import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { TowerGeometry } from './towerGeometry'
import type { ReliefGeometry } from './reliefGeometry'
import type { ZoneMesh, ZoneScene } from './zoneRenderTypes'

const HALF = .5
type Geometry = TowerGeometry | ReliefGeometry
interface Landmark {
  readonly mesh: ZoneMesh
  readonly geometry: Geometry
  readonly bounds: WorldBounds
}

/** One texture per loaded route, one mesh per nearby landmark. Only the
 * camera-relative vertex positions and visible faces change during play. */
export class ProjectedScenery {
  private readonly active = new Map<ZoneItem, Landmark>()

  constructor(
    private readonly scene: ZoneScene, private readonly key: string, canvas: HTMLCanvasElement,
    private readonly build: (item: ZoneItem) => Geometry | undefined,
    private readonly elevation: number,
  ) {
    const texture = scene.textures.create(key, canvas)
    if (!texture) throw new Error('Could not register scenery atlas')
    if (!texture.add('__BASE', 0, 0, 0, canvas.width, canvas.height)) {
      scene.textures.remove(key)
      throw new Error('Missing scenery atlas frame')
    }
  }

  private create(item: ZoneItem, geometry: Geometry): Landmark {
    const { x, y, scale, vertices, indices } = geometry
    const camera = this.scene.cameras.main
    geometry.project(camera.scrollX + camera.width * HALF, camera.scrollY + camera.height * HALF, 0)
    const mesh = this.scene.add.mesh2d(x, y, this.key, vertices, indices)
    mesh.indicesOrdered = indices
    mesh.useOrderedIndices = true
    mesh.setScale(scale)
    mesh.setRotation(item.angle)
    mesh.setDepth(WORLD_RENDER_DEPTH.environmentScenery + this.elevation)
    return { geometry, mesh, bounds: geometry.footprint() }
  }

  bind(wanted: ReadonlySet<ZoneItem>): void {
    for (const [item, landmark] of this.active) {
      if (wanted.has(item)) continue
      landmark.mesh.destroy()
      this.active.delete(item)
    }
    for (const item of wanted) {
      if (this.active.has(item)) continue
      const geometry = this.build(item)
      if (geometry) this.active.set(item, this.create(item, geometry))
    }
  }

  cull(inView: (bounds: WorldBounds) => boolean): void {
    for (const { mesh, bounds } of this.active.values()) {
      const visible = inView(bounds)
      if (mesh.visible !== visible) mesh.setVisible(visible)
    }
  }

  update(time: number): void {
    const camera = this.scene.cameras.main
    const x = camera.scrollX + camera.width * HALF, y = camera.scrollY + camera.height * HALF
    for (const { mesh, geometry } of this.active.values()) {
      if (mesh.visible) geometry.project(x, y, time)
    }
  }

  destroy(): void {
    for (const { mesh } of this.active.values()) mesh.destroy()
    this.active.clear()
    this.scene.textures.remove(this.key)
  }
}
