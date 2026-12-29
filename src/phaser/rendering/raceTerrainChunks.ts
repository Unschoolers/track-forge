import type { Vector2 } from '@/domain/model'
import type { TerrainPrimitive } from '@/phaser/rendering/terrainMesh'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import { MAX_SHORELINE_HALF_WIDTH } from '@/presentation/environments/shorelineMaterials'

export interface RaceTerrainChunk {
	readonly primitive: TerrainPrimitive
	readonly bounds: WorldBounds
}

export interface SpatialBatch<T> {
	readonly items: readonly T[]
	readonly bounds: WorldBounds
}

interface Visibility {
  readonly visible: boolean
  setVisible(visible: boolean): unknown
}

export interface StaticWorldBatch {
  readonly graphics: Visibility
  readonly bounds: WorldBounds
}

/** Keep the broad, padded window for residency. Only nearby batches need
 * the precise rotated camera test between window changes. */
export function collectNearbyBatches(
  batches: readonly StaticWorldBatch[], window: WorldBounds, nearby: StaticWorldBatch[],
): void {
  nearby.length = 0
  for (const batch of batches) {
    if (terrainChunkVisible(batch.bounds, window)) nearby.push(batch)
    else if (batch.graphics.visible) batch.graphics.setVisible(false)
  }
}

export function updateVisibleGraphics(items: readonly StaticWorldBatch[], visibleInCamera: (bounds: WorldBounds) => boolean): number {
  let count = 0
  for (const { graphics, bounds } of items) {
    const visible = visibleInCamera(bounds)
    if (graphics.visible !== visible) graphics.setVisible(visible)
    if (visible) count++
  }
  return count
}

/** Adjacent sprites share the existing spatial window without a container. */
export function batchVisibility(images: readonly Visibility[]): Visibility {
  return {
    get visible() { return images[0]?.visible ?? false },
    setVisible(visible: boolean) { for (const image of images) image.setVisible(visible) },
  }
}

/** Keep paint order while grouping static objects for cheap viewport culling. */
export function chunkSpatialItems<T>(
	items: readonly T[],
	pointsOf: (item: T) => readonly Vector2[],
	size = 64,
	padding = 4,
): readonly SpatialBatch<T>[] {
	if (!Number.isInteger(size) || size < 1) throw new RangeError('Chunk size must be a positive integer')
	const result: SpatialBatch<T>[] = []
	for (let start = 0; start < items.length; start += size) {
		const batch = items.slice(start, start + size)
		let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
		for (const item of batch) for (const point of pointsOf(item)) {
			left = Math.min(left, point.x)
			top = Math.min(top, point.y)
			right = Math.max(right, point.x)
			bottom = Math.max(bottom, point.y)
		}
		if (left !== Infinity) result.push({ items: batch, bounds: {
			left: left - padding, top: top - padding, right: right + padding, bottom: bottom + padding,
		} })
	}
	return result
}

// A pair of posts spans one road interval. A circuit-wide Graphics buffer
// otherwise tessellates every fixture on every frame, even far from the camera.
const LAMP_POSTS_PER_BATCH = 2
const MAX_LAMP_BATCHES = 128
const LAMP_FIXTURE_PADDING = 9

export function chunkRaceLampPosts<T extends { position: Vector2; shadowEnd: Vector2 }>(
  posts: readonly T[],
): readonly SpatialBatch<T>[] {
  const size = Math.max(LAMP_POSTS_PER_BATCH, Math.ceil(posts.length / MAX_LAMP_BATCHES))
  return chunkSpatialItems(posts, post => [post.position, post.shadowEnd], size, LAMP_FIXTURE_PADDING)
}

/** Split consecutive drawing commands without changing their painter's order. */
export function chunkRaceTerrain(
	primitives: readonly TerrainPrimitive[],
	size = 128,
): readonly RaceTerrainChunk[] {
	if (!Number.isInteger(size) || size < 1)
		throw new RangeError('Chunk size must be a positive integer')
	const result: RaceTerrainChunk[] = []
	const add = (primitive: TerrainPrimitive, points: readonly Vector2[]) => {
		if (!points.length) return
		let left = Infinity,
			top = Infinity,
			right = -Infinity,
			bottom = -Infinity
		for (const p of points) {
			left = Math.min(left, p.x)
			top = Math.min(top, p.y)
			right = Math.max(right, p.x)
			bottom = Math.max(bottom, p.y)
		}
		const padding = primitive.kind === 'shoreline' ? MAX_SHORELINE_HALF_WIDTH + 2 : 4
		result.push({
			primitive,
			bounds: {
				left: left - padding,
				top: top - padding,
				right: right + padding,
				bottom: bottom + padding,
			},
		})
	}
	for (const primitive of primitives) {
		if (primitive.kind === 'shoreline') {
			// Preserve complete rings and their join behavior.
			add(primitive, primitive.rings.flat())
		} else if (primitive.kind === 'water') {
			chunkWater(primitive, size, add)
		} else if (primitive.kind === 'hill-slope') {
			chunkHillSlope(primitive, size, add)
		} else {
			for (let i = 0; i < primitive.triangles.length; i += size) {
				const triangles = primitive.triangles.slice(i, i + size)
				add({ ...primitive, triangles }, triangles.flat())
			}
		}
	}
	return result
}

type AddTerrainChunk = (primitive: TerrainPrimitive, points: readonly Vector2[]) => void

function chunkWater(primitive: Extract<TerrainPrimitive, { kind: 'water' }>, size: number, add: AddTerrainChunk): void {
	for (let i = 0; i < primitive.triangles.length; i += size) {
		const triangles = primitive.triangles.slice(i, i + size)
		add({ ...primitive, triangles, texture: [] }, triangles.flat())
	}
	for (let i = 0; i < primitive.texture.length; i += size) {
		const texture = primitive.texture.slice(i, i + size)
		add(
			{ ...primitive, triangles: [], texture },
			texture.flatMap((line) => [line.start, line.end]),
		)
	}
}

function chunkHillSlope(primitive: Extract<TerrainPrimitive, { kind: 'hill-slope' }>, size: number, add: AddTerrainChunk): void {
	// The renderer paints shade buckets in ascending order.
	for (let bucket = 0; bucket < 9; bucket += 1) {
		const facets = primitive.facets.filter(
			(facet) =>
				Math.max(0, Math.min(8, Math.round((facet.shade + 1) * 4))) ===
				bucket,
		)
		for (let i = 0; i < facets.length; i += size) {
			const batch = facets.slice(i, i + size)
			add(
				{
					...primitive,
					facets: batch,
					triangles: batch.map((facet) => facet.triangle),
				},
				batch.flatMap((facet) => [...facet.triangle]),
			)
		}
	}
}

/** A safety gutter lets the camera move between visibility updates without
 * hiding incoming geometry or recreating thousands of draw commands each frame. */
export function terrainVisibilityWindow(
  viewport: WorldBounds,
  previous?: WorldBounds,
  margin = 64,
): WorldBounds | null {
  if (![viewport.left, viewport.top, viewport.right, viewport.bottom].every(Number.isFinite)) {
    return viewport
  }
  if (previous &&
      viewport.left >= previous.left && viewport.right <= previous.right &&
      viewport.top >= previous.top && viewport.bottom <= previous.bottom) {
    return null
  }
  return {
    left: viewport.left - margin,
    top: viewport.top - margin,
    right: viewport.right + margin,
    bottom: viewport.bottom + margin,
  }
}

export function terrainChunkVisible(
  bounds: WorldBounds,
  viewport: WorldBounds,
): boolean {
  // Avoid a temporary Object.values array for every chunk on every update.
  return !Number.isFinite(viewport.left) ||
    !Number.isFinite(viewport.top) ||
    !Number.isFinite(viewport.right) ||
    !Number.isFinite(viewport.bottom) ||
    (bounds.left <= viewport.right &&
      bounds.right >= viewport.left &&
      bounds.top <= viewport.bottom &&
      bounds.bottom >= viewport.top)
}
