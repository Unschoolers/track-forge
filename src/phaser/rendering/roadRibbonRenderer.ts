import type Phaser from 'phaser'
import { circuitEdgePaintStyle, circuitEdgeStrips, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import { roadBlendColor } from '@/presentation/environments/roadBlendColor'
import { kidsRoomRoadOpacity, roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { roadSurfaceBlendWeight } from '@/presentation/environments/roadSurfaceBlend'
import { environmentRoadStrokes } from '@/presentation/environments/environmentRoadStrokes'
import { terrainRoadShadowAlpha } from '@/phaser/rendering/lighting'
import { roadGradeLight } from '@/presentation/environments/roadGradeTreatment'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { Vector2 } from '@/domain/model'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { RoadRibbonSample } from '@/domain/track/trackGeometry'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
export { buildRoadRibbonQuads, type RoadRibbonQuad } from '@/presentation/environments/roadRibbonQuads'
import {
  groundViewportBounds,
  type GroundViewport,
  type WorldBounds,
} from '@/presentation/environments/groundTexture'

// A typical batch covers up to 768 world units at six-unit path sampling.
const RIBBON_QUADS_PER_CHUNK = 128
const MAX_RIBBON_CHUNKS = 64
const MIDPOINT = .5
const FILL_COLORS = {
  edge: { day: 'edge', night: 'nightEdge' },
  road: { day: 'road', night: 'nightRoad' },
} as const

export type UpdateRoadRibbonVisibility = (view: GroundViewport, paddedViewport?: WorldBounds) => void

function hex(value: string): number {
  return Number.parseInt(value.slice(1), 16)
}

/**
 * Draw two fixed triangles instead of running Phaser's polygon tessellator
 * for every six-unit road segment. These are simple ruled ribbon quads.
 */
function fillQuad(
  graphics: Phaser.GameObjects.Graphics,
  points: readonly [Vector2, Vector2, Vector2, Vector2],
): void {
  const [a, b, c, d] = points
  graphics.fillTriangle(a.x, a.y, b.x, b.y, c.x, c.y)
  graphics.fillTriangle(a.x, a.y, c.x, c.y, d.x, d.y)
}

function kidsRoomFillOpacity(quad: RoadRibbonQuad, night: boolean): number {
  const { blend, from, to } = quad
  if (!blend) return kidsRoomRoadOpacity(quad.surface, night)
  const before = kidsRoomRoadOpacity(blend.before, night)
  const after = kidsRoomRoadOpacity(blend.after, night)
  return before + (after - before) * roadSurfaceBlendWeight(blend, (to.distance - from.distance) * MIDPOINT)
}

function fillVerge(graphics: Phaser.GameObjects.Graphics, { road: [a, b, c, d], edge: [e, f, g, h] }: RoadRibbonQuad): void {
  fillQuad(graphics, [e, f, b, a])
  fillQuad(graphics, [d, c, g, h])
}

function renderRoadRibbonFill(
  graphics: Phaser.GameObjects.Graphics,
  quads: readonly RoadRibbonQuad[],
  pass: 'edge' | 'road',
  { night, environmentId }: { night: boolean; environmentId: TrackEnvironmentId },
): void {
  const colorKey = FILL_COLORS[pass][night ? 'night' : 'day']
  const colors = {
    street: hex(roadColorsForEnvironment('street', environmentId)[colorKey]),
    dirt: hex(roadColorsForEnvironment('dirt', environmentId)[colorKey]),
    ice: hex(roadColorsForEnvironment('ice', environmentId)[colorKey]),
  }
  const adaptive = environmentId === 'kids-room'
  let previous: number | undefined
  let previousAlpha: number | undefined
  for (const quad of quads) {
    const color = quad.blend
      ? roadBlendColor(quad.blend, quad.to.distance - quad.from.distance, environmentId, colorKey)
      : colors[quad.surface]
    const alpha = adaptive && pass === 'road' ? kidsRoomFillOpacity(quad, night) : 1
    if (color !== previous || alpha !== previousAlpha) {
      graphics.fillStyle(color, alpha)
      previous = color
      previousAlpha = alpha
    }
    if (adaptive && pass === 'edge') fillVerge(graphics, quad)
    else fillQuad(graphics, quad[pass])
  }
  if (pass === 'road') renderRibbonGradeOverlays(graphics, quads, night)
}

function renderRibbonDetails(graphics: Phaser.GameObjects.Graphics, quads: readonly RoadRibbonQuad[], { night, environmentId, loopLength, paintEdges }: {
  night: boolean; environmentId: TrackEnvironmentId; loopLength?: number | undefined; paintEdges?: RibbonEdgePaint | undefined;
}): void {
  if (paintEdges) graphics.fillStyle(paintEdges.color, paintEdges.alpha)
  for (const quad of quads) {
    for (const stroke of environmentRoadStrokes(environmentId, quad.surface, quad.from, { to: quad.to, night, loopLength })) {
      graphics.lineStyle(stroke.width, stroke.color, stroke.alpha)
      graphics.lineBetween(stroke.start.x, stroke.start.y, stroke.end.x, stroke.end.y)
    }
    if (paintEdges) for (const strip of paintEdges.strips(quad)) fillQuad(graphics, strip)
  }
}

type RibbonEdgePaint = ReturnType<typeof circuitEdgePaintStyle> & { strips: ReturnType<typeof circuitEdgeStrips> }

function ribbonEdgePainter(path: RoadPath, night: boolean, environmentId: TrackEnvironmentId, wet: boolean): RibbonEdgePaint | undefined {
  if (!usesCircuitEdgePaint(environmentId)) return undefined
  return { ...circuitEdgePaintStyle(night, wet), strips: circuitEdgeStrips(path) }
}

function renderRibbonGradeOverlays(graphics: Phaser.GameObjects.Graphics, quads: readonly RoadRibbonQuad[], night: boolean): void {
  for (const quad of quads) {
    const { color, alpha } = roadGradeLight(quad.grade, quad.from, quad.to, night, quad.terrainHeight)
    if (alpha > 0) {
      graphics.fillStyle(color, alpha)
      fillQuad(graphics, quad.road)
    }
    const shadow = terrainRoadShadowAlpha(quad.terrainShadow ?? 0, night)
    if (shadow > 0) {
      graphics.fillStyle(0x08120d, shadow)
      fillQuad(graphics, quad.road)
    }
  }
}

export function renderRoadRibbon(
  graphics: Phaser.GameObjects.Graphics,
  path: RoadPath,
  ribbon: readonly RoadRibbonSample[],
  night: boolean,
  { environmentId = 'grass', wet = false }: { environmentId?: TrackEnvironmentId; wet?: boolean } = {},
): void {
  const quads = buildRoadRibbonQuads(path, ribbon)
  renderRoadRibbonFill(graphics, quads, 'edge', { night, environmentId })
  renderRoadRibbonFill(graphics, quads, 'road', { night, environmentId })
  renderRibbonDetails(graphics, quads, { night, environmentId, loopLength: path.closed ? path.totalLength : undefined, paintEdges: ribbonEdgePainter(path, night, environmentId, wet) })
}

export function validBounds({ left, top, right, bottom }: WorldBounds): boolean {
  return Number.isFinite(left) && Number.isFinite(top) &&
    Number.isFinite(right) && Number.isFinite(bottom) &&
    left <= right && top <= bottom
}

export function boundsVisible(bounds: WorldBounds | undefined, viewport: WorldBounds): boolean {
  return !validBounds(viewport) || !bounds || !validBounds(bounds) || (
    bounds.left <= viewport.right && bounds.right >= viewport.left &&
    bounds.top <= viewport.bottom && bounds.bottom >= viewport.top
  )
}

function ribbonChunkBounds(quads: readonly RoadRibbonQuad[]): WorldBounds {
  let left = Infinity
  let right = -Infinity
  let top = Infinity
  let bottom = -Infinity
  for (const quad of quads) {
    // Each road vertex lies between its sample's two edge vertices.
    for (const { x, y } of quad.edge) {
      left = Math.min(left, x)
      right = Math.max(right, x)
      top = Math.min(top, y)
      bottom = Math.max(bottom, y)
    }
  }
  return { left, top, right, bottom }
}

/** Creates race ribbon graphics once and culls their padded world-space bounds. */
export function renderRaceRoadRibbon(
  scene: Phaser.Scene,
  path: RoadPath,
  ribbon: readonly RoadRibbonSample[],
  night: boolean,
  { environmentId = 'grass', wet = false }: { environmentId?: TrackEnvironmentId; wet?: boolean } = {},
): UpdateRoadRibbonVisibility | undefined {
  if (ribbon.length <= 2 * RIBBON_QUADS_PER_CHUNK) return undefined
  const quads = buildRoadRibbonQuads(path, ribbon)
  const chunkSize = Math.max(RIBBON_QUADS_PER_CHUNK, Math.ceil(quads.length / MAX_RIBBON_CHUNKS))
  const edgeChunks = []
  for (let index = 0; index < quads.length; index += chunkSize) {
    const batch = quads.slice(index, index + chunkSize)
    const bounds = ribbonChunkBounds(batch)
    const edge = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRoadRibbonFill(edge, batch, 'edge', { night, environmentId })
    edgeChunks.push({ batch, bounds: validBounds(bounds) ? bounds : undefined, edge })
  }
  // Phaser keeps insertion order within one depth. Paint every edge before
  // any road strip so intersecting sections look the same as the shared renderer.
  const chunks = edgeChunks.map(({ batch, bounds, edge }) => {
    const road = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRoadRibbonFill(road, batch, 'road', { night, environmentId })
    return { batch, bounds, edge, road }
  })
  // Keep the full painter order consistent with an unchunked ribbon:
  // all edges, then all road fills, then all subtle material strokes.
  // Separate static detail objects share the same bounded visibility window.
  const paintEdges = ribbonEdgePainter(path, night, environmentId, wet)
  const materials = chunks.map(({ batch }) => {
    const detail = scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    renderRibbonDetails(detail, batch, { night, environmentId, loopLength: path.closed ? path.totalLength : undefined, paintEdges })
    return detail
  })

  return (view, paddedViewport) => {
    const viewport = paddedViewport ?? groundViewportBounds(view)
    chunks.forEach(({ bounds, edge, road }, index) => {
      const visible = boundsVisible(bounds, viewport)
      if (edge.visible !== visible) {
        edge.setVisible(visible)
        road.setVisible(visible)
      }
      const detail = materials[index]
      if (detail && detail.visible !== visible) detail.setVisible(visible)
    })
  }
}
