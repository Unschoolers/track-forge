import { isSurfaceId, type SurfaceId } from '../model.js'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from './trackEnvironmentId.js'

export const MAX_CATALOG_PREVIEW_POINTS = 128
const PREVIEW_EXTENT = 1000
type Point = { x: number; y: number; surface?: SurfaceId }
export type TrackCatalogPreview = {
  points: Point[]
  closed: boolean
  environmentId: TrackEnvironmentId
}

/** Bounded, aspect-preserving thumbnail of the validated road centerline.
 * No ghost, terrain, or signed export content is needed for catalog browsing. */
export function createCatalogPreview(path: { points: readonly Point[]; closed: boolean }, environmentId: unknown): TrackCatalogPreview {
  const { points, closed } = path
  if (points.length < (closed ? 3 : 2)) throw new Error('Invalid preview road.')
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('Invalid preview road coordinates.')
    minX = Math.min(minX, point.x); minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x); maxY = Math.max(maxY, point.y)
  }
  const extent = Math.max(maxX - minX, maxY - minY, 1)
  const count = Math.min(points.length, MAX_CATALOG_PREVIEW_POINTS)
  const sampled: Point[] = []
  for (let i = 0; i < count; i++) {
    const index = closed ? Math.floor(i * points.length / count) : Math.round(i * (points.length - 1) / (count - 1))
    const point = points[index]
    if (!point) throw new Error('Missing preview point.')
    sampled.push({ x: Math.round((point.x - minX) / extent * PREVIEW_EXTENT),
      y: Math.round((point.y - minY) / extent * PREVIEW_EXTENT),
      ...(point.surface === undefined ? {} : { surface: point.surface }) })
  }
  return { points: sampled, closed, environmentId: normalizeTrackEnvironmentId(environmentId) }
}

/** Validate the small optional projection at the API boundary. Missing metadata
 * is supported for listings published before thumbnails were introduced. */
export function decodeCatalogPreview(value: unknown): TrackCatalogPreview | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object') throw new Error('Invalid catalog preview.')
  const raw = value as Record<string, unknown>
  if (typeof raw.closed !== 'boolean' || typeof raw.environmentId !== 'string' ||
      normalizeTrackEnvironmentId(raw.environmentId) !== raw.environmentId ||
      !Array.isArray(raw.points) || raw.points.length < (raw.closed ? 3 : 2) ||
      raw.points.length > MAX_CATALOG_PREVIEW_POINTS) throw new Error('Invalid catalog preview.')
  const points = raw.points.map((point: unknown) => {
    if (!point || typeof point !== 'object') throw new Error('Invalid catalog preview point.')
    const { x, y, surface } = point as Record<string, unknown>
    if (typeof x !== 'number' || typeof y !== 'number' || !Number.isInteger(x) || !Number.isInteger(y) ||
        x < 0 || y < 0 || x > PREVIEW_EXTENT || y > PREVIEW_EXTENT) throw new Error('Invalid catalog preview point.')
    if (surface !== undefined && !isSurfaceId(surface)) throw new Error('Invalid catalog preview surface.')
    return { x, y, ...(surface === undefined ? {} : { surface }) }
  })
  return { points, closed: raw.closed, environmentId: normalizeTrackEnvironmentId(raw.environmentId) }
}
