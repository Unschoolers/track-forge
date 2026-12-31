import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { RoomAction } from '@/presentation/environments/kidsRoom/roomActions'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import type { ProjectedGeometry } from './projectedGeometry'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { zoneLayerDepth } from './sceneryHeight'
import type { PoolableZoneMesh, ZoneMesh, ZoneScene } from './zoneRenderTypes'

const HALF = .5
const RECENT_LIMIT = 32
const PREPARED_LIMIT = 256
const SHELL_LIMIT = 32
const MAX_VERTEX_VALUES = 1024
function poolable(mesh: ZoneMesh): mesh is PoolableZoneMesh {
  return !!mesh.addToDisplayList && !!mesh.removeFromDisplayList && !!mesh.setPosition &&
    !!mesh.vertices && !!mesh.indices
}

interface Landmark<T> {
  readonly item: T
  readonly mesh: ZoneMesh
  readonly geometry: ProjectedGeometry
  readonly bounds: WorldBounds
}

/** One texture per loaded route, one mesh per nearby landmark. Only the
 * camera-relative vertex positions and visible faces change during play. */
export class ProjectedScenery<T extends ZoneItem | RoomAction = ZoneItem> {
  private readonly prepared = new Map<T, ProjectedGeometry>()
  private readonly shells: PoolableZoneMesh[] = []
  private readonly active = new Map<T, Landmark<T>>()
  private recent = new Map<T, ProjectedGeometry>()
  private departing = new Map<T, ProjectedGeometry>()
  // The padded window can hold many more meshes than the rotated viewport.
  // Keep references to residents only until the next bind.
  private readonly residents: Landmark<T>[] = []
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

  /** The preview generator prepares small fixture-free geometry without touching display objects. */
  *prepare(items: Iterable<T>): Generator<void> {
    let inspected = 0
    for (const item of items) {
      if (inspected++ >= PREPARED_LIMIT) break
      const geometry = this.build(item)
      if (geometry?.reusable && geometry.vertices.length <= MAX_VERTEX_VALUES) this.prepared.set(item, geometry)
      yield
    }
  }

  private takeShell(x: number, y: number, vertices: number[], indices: number[]): ZoneMesh {
    const mesh = this.shells.pop()
    if (!mesh) return this.scene.add.mesh2d(x, y, this.key, vertices, indices)
    mesh.vertices = vertices
    mesh.indices = indices
    mesh.setPosition(x, y)
    mesh.setVisible(true)
    // Appending makes the ordering identical to newly constructed meshes,
    // including overlapping landmarks with equal depth.
    mesh.addToDisplayList()
    return mesh
  }

  private releaseShell(mesh: ZoneMesh): void {
    if (this.shells.length >= SHELL_LIMIT || !poolable(mesh)) {
      mesh.destroy()
      return
    }
    mesh.removeFromDisplayList()
    mesh.setVisible(false)
    mesh.vertices = []
    mesh.indices = []
    mesh.indicesOrdered = null
    this.shells.push(mesh)
  }

  private create(item: T, geometry: ProjectedGeometry): Landmark<T> {
    const { x, y, scale, vertices, indices } = geometry
    const camera = this.scene.cameras.main
    geometry.project(camera.scrollX + camera.width * HALF, camera.scrollY + camera.height * HALF, 0)
    const mesh = this.takeShell(x, y, vertices, indices)
    mesh.indicesOrdered = indices
    mesh.useOrderedIndices = true
    mesh.setScale(scale)
    mesh.setRotation(item.angle)
    const base = 'action' in item ? WORLD_RENDER_DEPTH.environmentScenery : zoneLayerDepth(item)
    mesh.setDepth(base + this.elevation(item))
    return { item, geometry, mesh, bounds: geometry.footprint() }
  }

  // Camera turns can repeatedly move the same row across the padded window.
  // Keep only small local buffers. Pooled mesh shells no longer reference these.
  private retire(item: T, geometry: ProjectedGeometry): void {
    if (this.departing.size >= RECENT_LIMIT || !geometry.reusable || geometry.vertices.length > MAX_VERTEX_VALUES) return
    this.departing.set(item, geometry)
  }

  bind(wanted: ReadonlySet<T>): void {
    for (const { item, geometry, mesh } of this.residents) {
      if (wanted.has(item)) continue
      this.releaseShell(mesh)
      this.retire(item, geometry)
      this.active.delete(item)
    }
    if (this.active.size === this.residents.length && this.active.size === wanted.size) return
    let changed = this.active.size !== this.residents.length
    for (const item of wanted) {
      if (this.active.has(item)) continue
      const geometry = this.prepared.get(item) ?? this.recent.get(item) ?? this.build(item)
      if (!geometry) continue
      this.active.set(item, this.create(item, geometry))
      changed = true
    }
    if (!changed) return
    const previous = this.recent
    previous.clear()
    this.recent = this.departing
    this.departing = previous
    let count = 0
    let visible = 0
    for (const landmark of this.active.values()) {
      this.residents[count++] = landmark
      // Previews can update without a race visibility pass.
      if (landmark.mesh.visible) this.visible[visible++] = landmark.geometry
    }
    this.residents.length = count
    this.visible.length = visible
    this.visibleCount = visible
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
    for (const mesh of this.shells) mesh.destroy()
    this.shells.length = 0
    this.prepared.clear()
    this.recent.clear()
    this.departing.clear()
    this.residents.length = 0
    this.visible.length = 0
    this.visibleCount = 0
    this.scene.textures.remove(this.key)
  }
}
