import type { TowerSheet } from '@/presentation/environments/cityscape/towerAtlas'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { TowerGeometry } from './towerGeometry'
import type { ZoneMesh, ZoneScene } from './zoneRenderTypes'

const HALF = .5
const ELEVATION = .31
interface Tower {
  readonly mesh: ZoneMesh
  readonly geometry: TowerGeometry
  readonly bounds: WorldBounds
}

/** One texture per loaded route, one mesh per nearby tower. Only the
 * camera-relative vertex positions and visible faces change during play. */
export class DowntownTowers {
  private readonly active = new Map<ZoneItem, Tower>()

  constructor(private readonly scene: ZoneScene, private readonly key: string, private readonly sheet: TowerSheet, private readonly night: boolean) {
    const { canvas } = sheet
    const texture = scene.textures.create(key, canvas)
    if (!texture) throw new Error('Could not register the Downtown atlas')
    if (!texture.add('__BASE', 0, 0, 0, canvas.width, canvas.height)) {
      scene.textures.remove(key)
      throw new Error('Missing Downtown atlas frame')
    }
  }

  private create(item: ZoneItem): Tower {
    const geometry = new TowerGeometry(item, this.sheet, this.night)
    const { x, y, scale, vertices, indices } = geometry
    const camera = this.scene.cameras.main
    geometry.project(camera.scrollX + camera.width * HALF, camera.scrollY + camera.height * HALF, 0)
    const mesh = this.scene.add.mesh2d(x, y, this.key, vertices, indices)
    mesh.indicesOrdered = indices
    mesh.useOrderedIndices = true
    mesh.setScale(scale)
    mesh.setRotation(item.angle)
    mesh.setDepth(WORLD_RENDER_DEPTH.environmentScenery + ELEVATION)
    return { geometry, mesh, bounds: geometry.footprint() }
  }

  bind(wanted: ReadonlySet<ZoneItem>): void {
    for (const [item, tower] of this.active) {
      if (wanted.has(item)) continue
      tower.mesh.destroy()
      this.active.delete(item)
    }
    for (const item of wanted) {
      if (item.feature === 'downtown-block' && !this.active.has(item)) this.active.set(item, this.create(item))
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
