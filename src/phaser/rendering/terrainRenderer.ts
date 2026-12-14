import type Phaser from 'phaser'
import { slopeLightOverlay } from '@/phaser/rendering/lighting'
import { GRASS_ENVIRONMENT } from '@/presentation/environments/grass'
import type { EnvironmentPalette } from '@/presentation/environments/types'
import { shorelineBands } from '@/presentation/environments/shorelineMaterials'
import { WORLD_ELEVATION } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import type { TerrainCellPreview } from '@/phaser/input/editorInput'
import {
  buildTerrainPresentation,
  type TerrainPresentationDetail,
  type RegionalTerrainMeshCache,
} from '@/phaser/rendering/terrainMesh'
import type {
  TerrainPreviewBounds,
  TerrainPreviewRoadSegment,
} from '@/phaser/rendering/terrainPreview'
import {
  terrainPreviewSegmentIntersectsBounds,
} from '@/phaser/rendering/terrainPreview'
import type {
  TerrainTriangle,
} from '@/phaser/rendering/terrainTopology'

export {
  buildTerrainPresentation,
  compileTerrainPresentation,
  TERRAIN_PRESENTATION_LIMITS,
  TerrainPresentationBudgetError,
  type TerrainPresentation,
  type TerrainPresentationStats,
  type TerrainPresentationDetail,
  type TerrainPrimitive,
} from '@/phaser/rendering/terrainMesh'

function fillTriangle(
  graphics: Phaser.GameObjects.Graphics,
  triangle: TerrainTriangle,
): void {
  graphics.fillTriangle(
    triangle[0].x,
    triangle[0].y,
    triangle[1].x,
    triangle[1].y,
    triangle[2].x,
    triangle[2].y,
  )
}

function strokeRing(
  graphics: Phaser.GameObjects.Graphics,
  ring: readonly Vector2[],
): void {
  const first = ring[0]
  if (!first) return
  graphics.beginPath()
  graphics.moveTo(first.x, first.y)
  for (const point of ring.slice(1)) graphics.lineTo(point.x, point.y)
  graphics.closePath()
  graphics.strokePath()
}

/** Higher terraces use a restrained warm shadow cue shared by every theme. */
function hillColorAtHeight(color: number, height: number): number {
  if (height < WORLD_ELEVATION.levelHeight * 2 - 0.001) return color
  const amount = 0.16
  const target = 0x14120e
  const channel = (shift: number): number => Math.round(
    ((color >> shift) & 0xff) * (1 - amount) + ((target >> shift) & 0xff) * amount,
  )
  return (channel(16) << 16) | (channel(8) << 8) | channel(0)
}

export function renderTerrain(
  graphics: Phaser.GameObjects.Graphics,
  surface: TerrainSurface,
  night: boolean,
  { detail = 'full', palette = night ? GRASS_ENVIRONMENT.night : GRASS_ENVIRONMENT.day, regionalCache }: {
    detail?: TerrainPresentationDetail | undefined
    palette?: EnvironmentPalette | undefined
    regionalCache?: RegionalTerrainMeshCache | undefined
  } = {},
): void {
  renderTerrainPrimitives(graphics, buildTerrainPresentation(surface, detail, regionalCache), night, palette)
}

function renderHillSlope(
  graphics: Phaser.GameObjects.Graphics,
  primitive: Extract<import('@/phaser/rendering/terrainMesh').TerrainPrimitive, { kind: 'hill-slope' }>,
  night: boolean,
  palette: EnvironmentPalette,
): void {
  // Adjacent facets do not overlap. Bucket their subtle light gradients
  // so the renderer emits at most nine fill-state changes per chunk
  // instead of one state change for every hill triangle.
  const base = hillColorAtHeight(palette.hillSlope, primitive.height)
  const shadeBuckets: TerrainTriangle[][] = Array.from(
    { length: 9 },
    () => [],
  )
  for (const facet of primitive.facets) {
    const bucket = Math.max(
      0,
      Math.min(8, Math.round((facet.shade + 1) * 4)),
    )
    shadeBuckets[bucket]?.push(facet.triangle)
  }
  for (let bucket = 0; bucket < shadeBuckets.length; bucket += 1) {
    const triangles = shadeBuckets[bucket]
    if (!triangles || triangles.length === 0) continue
    const { color, alpha } = slopeLightOverlay(bucket / 4 - 1, night)
    const channel = (shift: number): number => Math.round(
      ((base >> shift) & 255) * (1 - alpha) + ((color >> shift) & 255) * alpha,
    )
    graphics.fillStyle((channel(16) << 16) | (channel(8) << 8) | channel(0), 0.82)
    for (const triangle of triangles) fillTriangle(graphics, triangle)
  }
}

function renderWater(graphics: Phaser.GameObjects.Graphics, primitive: Extract<import('@/phaser/rendering/terrainMesh').TerrainPrimitive, { kind: 'water' }>, night: boolean, palette: EnvironmentPalette): void {
  graphics.fillStyle(palette.waterFill ?? (night ? 0x183f52 : 0x287c9c), 1)
  for (const triangle of primitive.triangles) {
    fillTriangle(graphics, triangle)
  }
  graphics.lineStyle(1.25, palette.waterRipple ?? (night ? 0x6c9baa : 0x9bd8e8), 0.34)
  for (const line of primitive.texture) {
    graphics.lineBetween(
      line.start.x,
      line.start.y,
      line.end.x,
      line.end.y,
    )
  }
}

function renderShoreline(graphics: Phaser.GameObjects.Graphics, primitive: Extract<import('@/phaser/rendering/terrainMesh').TerrainPrimitive, { kind: 'shoreline' }>, night: boolean, palette: EnvironmentPalette): void {
  for (const band of shorelineBands(palette, night)) {
    graphics.lineStyle(band.width, band.color, band.alpha)
    for (const ring of primitive.rings) strokeRing(graphics, ring)
  }
}

export function renderTerrainPrimitives(
  graphics: Phaser.GameObjects.Graphics,
  primitives: readonly import('@/phaser/rendering/terrainMesh').TerrainPrimitive[],
  night: boolean,
  palette: EnvironmentPalette,
): void {
  for (const primitive of primitives) {
    switch (primitive.kind) {
      case 'water':
        renderWater(graphics, primitive, night, palette)
        break
      case 'shoreline':
        renderShoreline(graphics, primitive, night, palette)
        break
      case 'hill-shadow':
        graphics.fillStyle(0x08120d, night ? 0.16 : 0.24)
        for (const triangle of primitive.triangles) {
          fillTriangle(graphics, triangle)
        }
        break
      case 'hill-slope': {
        renderHillSlope(graphics, primitive, night, palette)
        break
      }
      case 'hill-plateau':
        graphics.fillStyle(hillColorAtHeight(palette.hillPlateau, primitive.height), 1)
        for (const triangle of primitive.triangles) {
          fillTriangle(graphics, triangle)
        }
        break
    }
  }
}

export function renderTerrainPreview(
  graphics: Phaser.GameObjects.Graphics,
  preview: TerrainCellPreview | null,
  night: boolean,
  palette?: EnvironmentPalette,
): void {
  if (!preview) return
  const color =
    preview.kind === 'water'
      ? palette?.waterFill ?? (night ? 0x5ca7c2 : 0x2f9fc6)
      : preview.kind === 'hill' || preview.kind === 'hill2'
        ? palette?.hillPlateau ?? (night ? 0x8cb873 : 0x72bd68)
        : night ? 0xd6c99e : 0xe4d8ad
  const { cellSize } = WORLD_ELEVATION

  graphics.fillStyle(color, 0.2)
  for (const cell of preview.cells) {
    graphics.fillRect(
      cell.column * cellSize,
      cell.row * cellSize,
      cellSize,
      cellSize,
    )
  }
  graphics.lineStyle(3, color, 0.92)
  graphics.strokeCircle(
    preview.position.x,
    preview.position.y,
    preview.radius,
  )
  graphics.fillStyle(color, 0.9)
  graphics.fillCircle(preview.position.x, preview.position.y, 3)
}

/**
 * Renders a bounded candidate terrain surface without duplicating topology
 * compilation. The alpha treatment keeps committed terrain readable while
 * exposing the shoreline, hill profile, and affected canonical road grades.
 */
/** Preserve coarse AABB preview culling without per-triangle arrays. */
export function triangleIntersectsBounds(
  triangle: TerrainTriangle,
  bounds: Pick<TerrainPreviewBounds, 'left' | 'right' | 'top' | 'bottom'>,
): boolean {
  const [a, b, c] = triangle
  return Math.max(a.x, b.x, c.x) >= bounds.left &&
    Math.min(a.x, b.x, c.x) <= bounds.right &&
    Math.max(a.y, b.y, c.y) >= bounds.top &&
    Math.min(a.y, b.y, c.y) <= bounds.bottom
}

function fillPreviewTriangle(
  graphics: Phaser.GameObjects.Graphics,
  triangle: TerrainTriangle,
  bounds: TerrainPreviewBounds,
): void {
  if (triangleIntersectsBounds(triangle, bounds)) fillTriangle(graphics, triangle)
}

function renderTerrainImpactPrimitive(
  graphics: Phaser.GameObjects.Graphics,
  primitive: import('@/phaser/rendering/terrainMesh').TerrainPrimitive,
  night: boolean,
  bounds: TerrainPreviewBounds,
  palette?: EnvironmentPalette,
): void {
  switch (primitive.kind) {
    case 'water':
      renderImpactTriangles(graphics, primitive.triangles, bounds,
        palette?.waterFill ?? (night ? 0x5ca7c2 : 0x2f9fc6), 0.28)
      break
    case 'shoreline':
      break
    case 'hill-shadow':
      renderImpactTriangles(graphics, primitive.triangles, bounds, 0x08120d, night ? 0.1 : 0.14)
      break
    case 'hill-slope':
      renderImpactFacets(graphics, primitive.facets, bounds,
        hillColorAtHeight(palette?.hillSlope ?? (night ? 0x8cb873 : 0x72bd68), primitive.height))
      break
    case 'hill-plateau':
      renderImpactTriangles(graphics, primitive.triangles, bounds,
        hillColorAtHeight(palette?.hillPlateau ?? (night ? 0x8cb873 : 0x72bd68), primitive.height), 0.28)
      break
  }
}

function renderImpactTriangles(
  graphics: Phaser.GameObjects.Graphics, triangles: readonly TerrainTriangle[],
  bounds: TerrainPreviewBounds, color: number, alpha: number,
): void {
  graphics.fillStyle(color, alpha)
  for (const triangle of triangles) fillPreviewTriangle(graphics, triangle, bounds)
}

function renderImpactFacets(
  graphics: Phaser.GameObjects.Graphics,
  facets: readonly Extract<import('@/phaser/rendering/terrainMesh').TerrainPrimitive, { kind: 'hill-slope' }>['facets'][number][],
  bounds: TerrainPreviewBounds, color: number,
): void {
  graphics.fillStyle(color, 0.22)
  for (const facet of facets) fillPreviewTriangle(graphics, facet.triangle, bounds)
}

function renderTerrainImpactContours(
  graphics: Phaser.GameObjects.Graphics,
  surface: TerrainSurface,
  night: boolean,
  bounds: TerrainPreviewBounds,
  palette?: EnvironmentPalette,
): void {
  const waterColor = palette?.waterShoreline ?? (night ? 0x9bd8e8 : 0x287c9c)
  const hillColor = palette?.hillSlope ?? (night ? 0xb1d19f : 0x397a43)
  for (const contour of surface.contours) {
    const color = contour.kind === 'water' ? waterColor : hillColor
    graphics.lineStyle(2.5, color, 0.86)
    for (let index = 0; index < contour.points.length; index += 1) {
      const start = contour.points[index]
      const end = contour.points[(index + 1) % contour.points.length]
      if (!start || !end || !terrainPreviewSegmentIntersectsBounds(start, end, bounds)) continue
      graphics.lineBetween(start.x, start.y, end.x, end.y)
    }
  }
}

function renderTerrainImpactRoadGrades(
  graphics: Phaser.GameObjects.Graphics,
  roadSegments: readonly TerrainPreviewRoadSegment[],
  night: boolean,
): void {
  for (const segment of roadSegments) {
    const steepening = Math.abs(segment.gradeDelta) > 0.000_1
    const color = steepening ? night ? 0xffc36c : 0xc96618 : night ? 0xd6c99e : 0x6f5b2e
    const alpha = Math.min(1, 0.72 + Math.abs(segment.grade) * 4 + Math.abs(segment.heightDelta) / 24)
    graphics.lineStyle(5, color, alpha)
    graphics.lineBetween(segment.start.x, segment.start.y, segment.end.x, segment.end.y)
  }
}

export function renderTerrainImpactPreview(
  graphics: Phaser.GameObjects.Graphics,
  surface: TerrainSurface,
  roadSegments: readonly TerrainPreviewRoadSegment[],
  { night, bounds, palette }: { night: boolean; bounds: TerrainPreviewBounds; palette?: EnvironmentPalette | undefined },
): void {
  // Impact overlays only need one quad per terrain cell, not four.
  for (const primitive of buildTerrainPresentation(surface, 'overview')) {
    renderTerrainImpactPrimitive(graphics, primitive, night, bounds, palette)
  }
  renderTerrainImpactContours(graphics, surface, night, bounds, palette)
  renderTerrainImpactRoadGrades(graphics, roadSegments, night)
}
