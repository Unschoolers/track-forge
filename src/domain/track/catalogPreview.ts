import { isSurfaceId, type SurfaceId } from '../model.js'
import { MAX_ROAD_SPLITS } from './roadSplitLimits.js'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from './trackEnvironmentId.js'

export const MAX_CATALOG_PREVIEW_POINTS = 128
const MAX_CATALOG_ARM_POINTS = 16
const PREVIEW_EXTENT = 1000
type Point = { x: number; y: number; surface?: SurfaceId }
type PreviewArm = { readonly points: readonly Point[]; readonly closed: boolean }
type CatalogSplit = { readonly path: PreviewArm }
export type TrackCatalogPreview = {
  points: Point[]
  closed: boolean
  environmentId: TrackEnvironmentId
  splits?: readonly CatalogSplit[]
}

function projection(points: readonly Point[]): (point: Point) => Point {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity
  for (const point of points) {
    if (!Number.isFinite(point.x) || !Number.isFinite(point.y)) throw new Error('Invalid preview road coordinates.')
    minX = Math.min(minX, point.x)
    minY = Math.min(minY, point.y)
    maxX = Math.max(maxX, point.x)
    maxY = Math.max(maxY, point.y)
  }
  const extent = Math.max(maxX - minX, maxY - minY, 1)
  return point => ({
    x: Math.round((point.x - minX) / extent * PREVIEW_EXTENT),
    y: Math.round((point.y - minY) / extent * PREVIEW_EXTENT),
    ...(point.surface === undefined ? {} : { surface: point.surface }),
  })
}

function samplePreview({ points, closed }: PreviewArm, limit: number, project: (point: Point) => Point): Point[] {
  if (points.length < (closed ? 3 : 2)) throw new Error('Invalid preview road.')
  const count = Math.min(points.length, limit)
  const sampled: Point[] = []
  for (let i = 0; i < count; i++) {
    const index = closed ? Math.floor(i * points.length / count) : Math.round(i * (points.length - 1) / (count - 1))
    const point = points[index]
    if (!point) throw new Error('Missing preview point.')
    sampled.push(project(point))
  }
  return sampled
}

/** Bounded, aspect-preserving thumbnail of both arms on one projection. */
export function createCatalogPreview(
  path: PreviewArm & { readonly splits?: readonly CatalogSplit[] }, environmentId: unknown,
): TrackCatalogPreview {
  const arms = path.splits ?? []
  if (arms.length > MAX_ROAD_SPLITS) throw new Error('Invalid catalog preview split count.')
  const project = projection([...path.points, ...arms.flatMap(split => split.path.points)])
  const splits = arms.map(split => ({
    path: { points: samplePreview(split.path, MAX_CATALOG_ARM_POINTS, project), closed: false },
  }))
  return { points: samplePreview(path, MAX_CATALOG_PREVIEW_POINTS, project), closed: path.closed,
    environmentId: normalizeTrackEnvironmentId(environmentId), ...(splits.length ? { splits } : {}) }
}

function isPreviewCoordinate(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0 && value <= PREVIEW_EXTENT
}

function decodePreviewPoint(point: unknown): Point {
  if (!point || typeof point !== 'object' || !('x' in point) || !('y' in point) ||
    !isPreviewCoordinate(point.x) || !isPreviewCoordinate(point.y)) throw new Error('Invalid catalog preview point.')
  const surface = 'surface' in point ? point.surface : undefined
  if (surface !== undefined && !isSurfaceId(surface)) throw new Error('Invalid catalog preview surface.')
  return { x: point.x, y: point.y, ...(surface === undefined ? {} : { surface }) }
}

function decodeCatalogSplit(value: unknown): CatalogSplit {
  if (!value || typeof value !== 'object' || !('path' in value)) throw new Error('Invalid catalog preview split.')
  const path = value.path
  if (!path || typeof path !== 'object' || !('closed' in path) || path.closed !== false ||
    !('points' in path) || !Array.isArray(path.points) || path.points.length < 2 ||
    path.points.length > MAX_CATALOG_ARM_POINTS) throw new Error('Invalid catalog preview arm.')
  return { path: { closed: false, points: path.points.map(decodePreviewPoint) } }
}

function decodeCatalogSplits(value: unknown): readonly CatalogSplit[] {
  if (value === undefined) return []
  if (!Array.isArray(value) || value.length > MAX_ROAD_SPLITS) throw new Error('Invalid catalog preview split count.')
  return value.map(decodeCatalogSplit)
}

/** Validate the optional projection, including listings before thumbnails were introduced. */
export function decodeCatalogPreview(value: unknown): TrackCatalogPreview | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object') throw new Error('Invalid catalog preview.')
  const raw = value as Record<string, unknown>
  if (typeof raw.closed !== 'boolean' || typeof raw.environmentId !== 'string' ||
      normalizeTrackEnvironmentId(raw.environmentId) !== raw.environmentId ||
      !Array.isArray(raw.points) || raw.points.length < (raw.closed ? 3 : 2) ||
      raw.points.length > MAX_CATALOG_PREVIEW_POINTS) throw new Error('Invalid catalog preview.')
  const points = raw.points.map(decodePreviewPoint)
  const splits = decodeCatalogSplits(raw.splits)
  return { points, closed: raw.closed, environmentId: normalizeTrackEnvironmentId(raw.environmentId),
    ...(splits.length ? { splits } : {}) }
}
