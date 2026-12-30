import type Phaser from 'phaser'
import { WORLD_ELEVATION } from '@/domain/config'
import { GROUND_TILE_SIZE, type GroundTile } from '@/presentation/environments/groundTexture'
import type { TerrainElevation } from './terrainElevation'

const STEP = WORLD_ELEVATION.cellSize
const CELLS = GROUND_TILE_SIZE / STEP
const SIDE = CELLS + 1
const STRIDE = 4
const UV = { u: 2, v: 3 }
type UVBounds = Pick<Phaser.Textures.Frame, 'u0' | 'v0' | 'u1' | 'v1'>

interface TileFrame {
  readonly tile: GroundTile
  readonly texture: string
  readonly frame: string
}

// Ordered pairs match Phaser's TL, BL, TR, BR quad batch. Every tile uses
// these same indices, including partial texture pages and negative world cells.
function gridIndices(): number[] {
  const result: number[] = []
  for (let row = 0; row < CELLS; row++) {
    for (let column = 0; column < CELLS; column++) {
      const i = row * SIDE + column
      result.push(i, i + SIDE, i + 1, 0, i + SIDE, i + 1, i + SIDE + 1, 0)
    }
  }
  return result
}
const INDICES = gridIndices()

export class TerrainPatch {
  readonly left: number
  readonly top: number
  readonly lifts = new Float32Array(SIDE * SIDE)

  constructor(tile: GroundTile, private readonly elevation: TerrainElevation) {
    this.left = tile.x * GROUND_TILE_SIZE
    this.top = tile.y * GROUND_TILE_SIZE
    for (let row = 0; row < SIDE; row++) {
      for (let column = 0; column < SIDE; column++) {
        this.lifts[row * SIDE + column] = elevation.vertex(this.left + column * STEP, this.top + row * STEP)
      }
    }
  }

  bind(points: number[], { u0, v0, u1, v1 }: UVBounds): void {
    for (let row = 0; row < SIDE; row++) {
      for (let column = 0; column < SIDE; column++) {
        const at = (row * SIDE + column) * STRIDE
        points[at] = this.left + column * STEP
        points[at + 1] = this.top + row * STEP
        points[at + UV.u] = u0 + (u1 - u0) * column / CELLS
        points[at + UV.v] = v0 + (v1 - v0) * row / CELLS
      }
    }
  }

  project(points: number[], centerX: number, centerY: number): void {
    const parallax = this.elevation.parallax
    for (let i = 0; i < this.lifts.length; i++) {
      const lift = this.lifts[i]
      if (!lift) continue
      const x = this.left + (i % SIDE) * STEP, y = this.top + Math.floor(i / SIDE) * STEP
      const dx = x - centerX, dy = y - centerY
      const scale = lift * parallax
      points[i * STRIDE] = x + dx * scale
      points[i * STRIDE + 1] = y + dy * scale
    }
  }
}

interface SurfaceSlot {
  readonly mesh: Phaser.GameObjects.Mesh2D
  patch: TerrainPatch
}

// Only the padded window owns meshes. No canvas, new atlas page or
// height queries on the driving path. Untouched tiles stay ordinary images.
export class TerrainSurfaceMesh {
  private readonly patches = new Map<GroundTile, TerrainPatch>()
  private readonly pool: SurfaceSlot[] = []
  private bound = 0

  constructor(private readonly scene: Phaser.Scene, private readonly depth: number, readonly elevation: TerrainElevation) {}

  register(tile: GroundTile): void {
    const patch = new TerrainPatch(tile, this.elevation)
    if (patch.lifts.some(lift => lift > 0)) this.patches.set(tile, patch)
  }

  bind<T extends TileFrame>(frames: T[]): T[] {
    const flat: T[] = []
    let count = 0
    for (const entry of frames) {
      const patch = this.patches.get(entry.tile)
      if (patch) this.bindPatch(count++, entry, patch)
      else flat.push(entry)
    }
    for (let i = count; i < this.bound; i++) this.pool[i]?.mesh.setVisible(false)
    this.bound = count
    return flat
  }

  private bindPatch(index: number, entry: TileFrame, patch: TerrainPatch): void {
    const { texture, frame } = entry
    let slot = this.pool[index]
    if (slot?.patch === patch) return
    if (!slot) {
      const mesh = this.scene.add.mesh2d(0, 0, texture, [], INDICES)
      mesh.indicesOrdered = INDICES
      mesh.useOrderedIndices = true
      mesh.setDepth(this.depth)
      slot = { mesh, patch }
      this.pool.push(slot)
    } else {
      slot.patch = patch
      slot.mesh.setTexture(texture)
    }
    patch.bind(slot.mesh.vertices, this.scene.textures.getFrame(texture, frame))
  }

  render(inView: (x: number, y: number) => boolean): number {
    let count = 0
    for (let i = 0; i < this.bound; i++) {
      const slot = this.pool[i]
      if (!slot) continue
      const { mesh, patch } = slot
      const visible = inView(patch.left, patch.top)
      if (mesh.visible !== visible) mesh.setVisible(visible)
      if (!visible) continue
      patch.project(mesh.vertices, this.elevation.centerX, this.elevation.centerY)
      count++
    }
    return count
  }

  destroy(): void {
    for (const slot of this.pool) slot.mesh.destroy()
    this.pool.length = 0
    this.patches.clear()
  }
}
