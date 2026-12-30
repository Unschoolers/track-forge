import type Phaser from 'phaser'
import {
  GROUND_TILE_SIZE, groundViewportBounds, type GroundViewport, type WorldBounds,
} from '@/presentation/environments/groundTexture'
import type { TerrainElevation } from './terrainElevation'
import { terrainChunkVisible } from './raceTerrainChunks'
import { validRaceViewport } from './raceTileVisibility'

const DIAMETER = 2
const ELLIPSE_SMOOTHNESS = 32

type TreeAnchor = ReturnType<TerrainElevation['anchor']>
type TreeFootprint = { readonly x: number; readonly y: number; readonly radiusX: number; readonly radiusY: number }
type TreeEllipse = TreeFootprint & { readonly color: number; readonly alpha: number }
type TreeMember = Partial<Phaser.Types.GameObjects.SpriteGPULayer.Member> & { x: number; y: number }

interface MovingTree extends WorldBounds {
  readonly anchor: TreeAnchor
  readonly draw: (x: number, y: number, viewport: WorldBounds) => void
}

interface TreeChunk {
  left: number
  top: number
  right: number
  bottom: number
  readonly trees: MovingTree[]
  ellipses?: Phaser.GameObjects.Container
}

function visible(x: number, y: number, radius: number, viewport: WorldBounds): boolean {
  return x + radius >= viewport.left && y + radius >= viewport.top &&
    x - radius <= viewport.right && y - radius <= viewport.bottom
}

export function drawTreeEllipse(graphics: Phaser.GameObjects.Graphics, tree: TreeEllipse): void {
  graphics.fillStyle(tree.color, tree.alpha)
  graphics.fillEllipse(tree.x, tree.y, tree.radiusX * DIAMETER, tree.radiusY * DIAMETER)
}

/** Match Graphics.fillEllipse with geometry prepared once for moving shadows. */
export function createSceneryShadowEllipse(graphics: Phaser.GameObjects.Graphics, shape: TreeEllipse): Phaser.GameObjects.Ellipse {
  return graphics.scene.add.ellipse(shape.x, shape.y, shape.radiusX * DIAMETER, shape.radiusY * DIAMETER, shape.color, shape.alpha)
    .setDepth(graphics.depth).setSmoothness(ELLIPSE_SMOOTHNESS)
}

/** Camera-dependent members retain their existing GPU buffers and shading. */
export class ElevatedTrees {
  private readonly chunks = new Map<string, TreeChunk>()
  private displacement = 0
  private readonly search = { left: 0, top: 0, right: 0, bottom: 0 }
  private readonly viewport = { left: 0, top: 0, right: 0, bottom: 0 }

  constructor(private readonly elevation: TerrainElevation) {}

  trackMember(tree: TreeFootprint, member: TreeMember, layer: Phaser.GameObjects.SpriteGPULayer, index: number): void {
    const anchor = this.elevation.anchor(tree.x, tree.y)
    if (!anchor.raised) return
    const radius = Math.hypot(tree.radiusX, tree.radiusY)
    this.track(tree, anchor, radius, (x, y, viewport) => {
      if (x === member.x && y === member.y) return
      // Refresh the old position too if it would survive a camera jump on screen.
      if (!visible(x, y, radius, viewport) && !visible(member.x, member.y, radius, viewport)) return
      this.displacement = Math.max(this.displacement, Math.abs(x - tree.x), Math.abs(y - tree.y))
      member.x = x
      member.y = y
      layer.editMember(index, member)
    })
  }

  trackEllipse(graphics: Phaser.GameObjects.Graphics, tree: TreeEllipse): boolean {
    const anchor = this.elevation.anchor(tree.x, tree.y)
    if (!anchor.raised) return false
    const shadow = createSceneryShadowEllipse(graphics, tree)
    const radius = Math.max(tree.radiusX, tree.radiusY)
    const chunk = this.track(tree, anchor, radius, (x, y, viewport) => {
      const shown = visible(x, y, radius, viewport)
      if (shadow.visible !== shown) shadow.setVisible(shown)
      if (shown && (shadow.x !== x || shadow.y !== y)) shadow.setPosition(x, y)
    })
    chunk.ellipses ??= graphics.scene.add.container().setDepth(graphics.depth)
    chunk.ellipses.add(shadow)
    return true
  }

  updateForViewport(): ((view: GroundViewport) => void) | undefined {
    if (this.chunks.size === 0) return undefined
    const chunks = [...this.chunks.values()]
    return view => {
      if (!validRaceViewport(view)) return
      groundViewportBounds(view, this.viewport)
      // A GPU member can still be sitting at a previous projected position.
      // Include that reach in the broad phase but test the actual viewport when drawing.
      this.search.left = this.viewport.left - this.displacement
      this.search.right = this.viewport.right + this.displacement
      this.search.top = this.viewport.top - this.displacement
      this.search.bottom = this.viewport.bottom + this.displacement
      for (let i = 0; i < chunks.length; i++) {
        const chunk = chunks[i]
        if (chunk) this.updateChunk(chunk, view)
      }
    }
  }

  private track(tree: TreeFootprint, anchor: TreeAnchor, radius: number, draw: MovingTree['draw']): TreeChunk {
    const { x, y } = tree
    const entry = { left: x - radius, top: y - radius, right: x + radius, bottom: y + radius, anchor, draw }
    const key = `${Math.floor(x / GROUND_TILE_SIZE)},${Math.floor(y / GROUND_TILE_SIZE)}`
    let chunk = this.chunks.get(key)
    if (!chunk) {
      const { left, top, right, bottom } = entry
      chunk = { left, top, right, bottom, trees: [] }
      this.chunks.set(key, chunk)
    }
    chunk.left = Math.min(chunk.left, entry.left)
    chunk.top = Math.min(chunk.top, entry.top)
    chunk.right = Math.max(chunk.right, entry.right)
    chunk.bottom = Math.max(chunk.bottom, entry.bottom)
    chunk.trees.push(entry)
    return chunk
  }

  private updateChunk(chunk: TreeChunk, view: GroundViewport): void {
    const nearby = terrainChunkVisible(chunk, this.search)
    const layer = chunk.ellipses
    if (layer && layer.visible !== nearby) layer.setVisible(nearby)
    if (!nearby) return
    for (let i = 0; i < chunk.trees.length; i++) {
      const tree = chunk.trees[i]
      if (!tree || !terrainChunkVisible(tree, this.search)) continue
      tree.anchor.project(view.centerX, view.centerY)
      tree.draw(tree.anchor.x, tree.anchor.y, this.viewport)
    }
  }
}
