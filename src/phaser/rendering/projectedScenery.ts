import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { RoomAction } from '@/presentation/environments/kidsRoom/roomActions'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import type { ProjectedGeometry } from './projectedGeometry'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { zoneLayerDepth } from './sceneryHeight'
import type { ZoneMesh, ZoneScene } from './zoneRenderTypes'

const HALF = .5
interface Landmark {
  readonly mesh: ZoneMesh
  readonly geometry: ProjectedGeometry
  readonly bounds: WorldBounds
}

/** One texture per loaded route, one mesh per nearby landmark. Only the
 * camera-relative vertex positions and visible faces change during play. */
export class ProjectedScenery<T extends ZoneItem | RoomAction = ZoneItem> {
  private readonly active = new Map<T, Landmark>()
  // The padded window can hold many more meshes than the rotated viewport.
  // Keep references to residents only until the next bind.
  private readonly residents: Landmark[] = []
  private readonly visible: ProjectedGeometry[] = []
  private visibleCount = 0

  constructor(
    private readonly scene: ZoneScene, private readonly key: string, canvas: HTMLCanvasElement,
    private readonly build: (item: T) => ProjectedGeometry | undefined,
    private readonly elevation: (item: T) => number,
  ) {
    const texture = scene.textures.create(key, canvas)
    if (!texture) throw new Error('Could not register scenery atlas')
    if (!texture.add('__BASE', 0, 0, 0, canvas.width, canvas.height)) {
      scene.textures.remove(key)
      throw new Error('Missing scenery atlas frame')
    }
  }

  private create(item: T, geometry: ProjectedGeometry): Landmark {
    const { x, y, scale, vertices, indices } = geometry
    const camera = this.scene.cameras.main
    geometry.project(camera.scrollX + camera.width * HALF, camera.scrollY + camera.height * HALF, 0)
    const mesh = this.scene.add.mesh2d(x, y, this.key, vertices, indices)
    mesh.indicesOrdered = indices
    mesh.useOrderedIndices = true
    mesh.setScale(scale)
    mesh.setRotation(item.angle)
    const base = 'action' in item ? WORLD_RENDER_DEPTH.environmentScenery : zoneLayerDepth(item)
    mesh.setDepth(base + this.elevation(item))
    return { geometry, mesh, bounds: geometry.footprint() }
  }

  bind(wanted: ReadonlySet<T>): void {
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
    this.residents.length = 0
    this.visible.length = 0
    for (const landmark of this.active.values()) {
      this.residents.push(landmark)
      // Previews can update without a race visibility pass.
      if (landmark.mesh.visible) this.visible.push(landmark.geometry)
    }
    this.visibleCount = this.visible.length
  }

  cull(inView: (bounds: WorldBounds) => boolean): void {
    let count = 0
    for (const { mesh, bounds, geometry } of this.residents) {
      const visible = inView(bounds)
      if (mesh.visible !== visible) mesh.setVisible(visible)
      if (visible) this.visible[count++] = geometry
    }
    this.visibleCount = count
  }

  update(time: number): void {
    const camera = this.scene.cameras.main
    const x = camera.scrollX + camera.width * HALF, y = camera.scrollY + camera.height * HALF
    for (let i = 0; i < this.visibleCount; i++) this.visible[i]?.project(x, y, time)
  }

  destroy(): void {
    for (const { mesh } of this.active.values()) mesh.destroy()
    this.active.clear()
    this.residents.length = 0
    this.visible.length = 0
    this.visibleCount = 0
    this.scene.textures.remove(this.key)
  }
}
