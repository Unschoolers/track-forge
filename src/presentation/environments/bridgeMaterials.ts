import { ROAD_GEOMETRY } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { BRIDGE_PIER_FOOT_RADIUS, bridgeLerp as lerp, type BridgePrimitive, type BridgePaintCommand } from './bridgePrimitives'
import { appendJumpMarking } from './jumpLipMaterials'
import { roadColorsForEnvironment } from './roadMaterials'
import { environmentRoadStrokes } from './environmentRoadStrokes'
import { roadBlendColor, type RoadBlendColorKey } from './roadBlendColor'
import { roadGradeLight } from './roadGradeTreatment'
import type { RoadRibbonQuad } from './roadRibbonQuads'

export type { BridgePaintCommand } from './bridgePrimitives'

interface BridgePalette {
  readonly edge: number
  readonly face: number
  readonly support: number
  readonly rail: number
  readonly highlight: number
  readonly seam: number
  readonly hardware: number
}

interface BridgeTheme {
  readonly day: BridgePalette
  readonly night: BridgePalette
  readonly railSpacing: number
  readonly pierWidth: number
  readonly pierSeams: readonly number[]
}

/** Visual kits only: the existing authored road surface is never replaced. */
export const BRIDGE_THEMES = {
  grass: {
    day: { edge: 0x9b8c6b, face: 0x5e624c, support: 0x777b69, rail: 0x855b39, highlight: 0xd0a16a, seam: 0x493d30, hardware: 0x49372b },
    night: { edge: 0x515446, face: 0x303c34, support: 0x444f43, rail: 0x674c37, highlight: 0x9e825e, seam: 0x272c27, hardware: 0x302d27 },
    railSpacing: 24, pierWidth: 15, pierSeams: [0.42, 0.68],
  },
  desert: {
    day: { edge: 0xd1b07c, face: 0x9c6948, support: 0xb38a5e, rail: 0xcba16d, highlight: 0xf4d3a1, seam: 0x856443, hardware: 0x99744b },
    night: { edge: 0x75624e, face: 0x52453b, support: 0x6c5848, rail: 0x927758, highlight: 0xbba17d, seam: 0x403730, hardware: 0x665440 },
    railSpacing: 18, pierWidth: 16, pierSeams: [0.32, 0.56, 0.76],
  },
  cityscape: {
    day: { edge: 0x839298, face: 0x46535b, support: 0x828a88, rail: 0x415b6b, highlight: 0xc7d4d5, seam: 0x252e34, hardware: 0xa68160 },
    night: { edge: 0x485963, face: 0x222f39, support: 0x46565c, rail: 0x344e60, highlight: 0x91a6b0, seam: 0x17242f, hardware: 0x765b46 },
    railSpacing: 30, pierWidth: 18, pierSeams: [0.60],
  },
  'kids-room': {
    day: { edge: 0xc8a46e, face: 0x9b614b, support: 0xb56e48, rail: 0xb94e48, highlight: 0xf6cd74, seam: 0x455975, hardware: 0x3d82af },
    night: { edge: 0x73604e, face: 0x593d43, support: 0x744d40, rail: 0x874b52, highlight: 0xc6a66d, seam: 0x28394f, hardware: 0x376487 },
    railSpacing: 24, pierWidth: 17, pierSeams: [0.32, 0.64],
  },
} as const satisfies Record<TrackEnvironmentId, BridgeTheme>

const BRIDGE_RIM_WIDTH = 12
const RAIL_TRIM_INSET = 3
const CANONICAL_SHOULDER = (ROAD_GEOMETRY.edgeWidth - ROAD_GEOMETRY.surfaceWidth) / 2

/** Expand only the artwork outward from a canonical road edge. */
export function bridgeRimPoint(lane: Vector2, shoulder: Vector2, inset = 0): Vector2 {
  return lerp(lane, shoulder, (BRIDGE_RIM_WIDTH - inset) / CANONICAL_SHOULDER)
}

export function bridgeRailTrimPoint(lane: Vector2, shoulder: Vector2): Vector2 {
  return bridgeRimPoint(lane, shoulder, RAIL_TRIM_INSET)
}

export function bridgeRimPolygons(
  { road: [a, b, c, d], edge: [e, f, g, h] }: RoadRibbonQuad, raised = true,
): readonly RoadRibbonQuad['road'][] {
  if (!raised) return [[a, b, f, e], [d, c, g, h]]
  return [
    [a, b, bridgeRimPoint(b, f), bridgeRimPoint(a, e)],
    [d, c, bridgeRimPoint(c, g), bridgeRimPoint(d, h)],
  ]
}

function hex(value: string): number { return Number.parseInt(value.slice(1), 16) }

/** Distance-anchored joints survive resampling, curves and the loop seam. */
export function bridgeJointFractions(from: number, to: number, spacing: number): readonly number[] {
  if (![from, to, spacing].every(Number.isFinite) || to <= from || spacing <= 0) return []
  const first = Math.floor(from / spacing) + 1
  const last = Math.min(Math.floor(to / spacing), first + 31)
  return Array.from({ length: Math.max(0, last - first + 1) }, (_, i) => ((first + i) * spacing - from) / (to - from))
}

/** Add the slope overlay before the distance-anchored road markings. */
function appendVectorRoadDetails(
  commands: BridgePaintCommand[],
  polygon: Extract<BridgePaintCommand, { kind: 'fill' }>['polygon'],
  quad: RoadRibbonQuad,
  { environment, night, loopLength }: { environment: TrackEnvironmentId; night: boolean; loopLength: number | undefined },
): void {
  const { color, alpha } = roadGradeLight(quad.grade, quad.from, quad.to, night)
  if (alpha > 0) commands.push({ kind: 'fill', polygon, color, alpha })
  for (const detail of environmentRoadStrokes(environment, quad.surface, quad.from, { to: quad.to, night, loopLength })) {
    commands.push({ kind: 'line', ...detail })
  }
}

type BridgeLinePainter = (start: Vector2, end: Vector2, width: number, color: number, alpha?: number) => void

function spanOffset(point: Vector2, normal: Vector2, offset: number): Vector2 {
  return { x: point.x + normal.x * offset, y: point.y + normal.y * offset }
}

function spanNormal(start: Vector2, end: Vector2): Vector2 {
  const dx = end.x - start.x, dy = end.y - start.y
  const length = Math.hypot(dx, dy) || 1
  return { x: -dy / length, y: dx / length }
}

const PIER_PAINT = {
  abutmentExtraWidth: 4,
  collarDepth: 0.21,
  plinthStart: 0.76,
  groundShadow: { overhang: 2.5, thickness: 7, alpha: 0.59 },
  lightFace: { offset: 2.1, inset: 6 },
  shine: { offset: 3.6, thickness: 1.7, alpha: 0.72 },
  seam: { inset: 0.25, thickness: 1.3, alpha: 0.72 },
  plinth: { overhang: 1.5, top: 1.7, base: 1.4, baseAlpha: 0.76 },
} as const

function appendPier(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette, line: BridgeLinePainter): void {
  const { start, end } = primitive
  const normal = spanNormal(start, end)
  const { abutmentExtraWidth, collarDepth, plinthStart, groundShadow, lightFace, shine, seam, plinth } = PIER_PAINT
  const width = theme.pierWidth + (primitive.kind === 'abutment' ? abutmentExtraWidth : 0)
  const halfWidth = width / 2
  const foot = lerp(start, end, plinthStart)
  const crossbar = (point: Vector2, half: number, thickness: number, color: number, alpha = 1) =>
    line(spanOffset(point, normal, -half), spanOffset(point, normal, half), thickness, color, alpha)

  crossbar(end, Math.min(halfWidth + groundShadow.overhang, BRIDGE_PIER_FOOT_RADIUS), groundShadow.thickness, palette.seam, groundShadow.alpha)
  line(start, end, width, palette.face)
  line(spanOffset(start, normal, lightFace.offset), spanOffset(end, normal, lightFace.offset), width - lightFace.inset, palette.support)
  line(spanOffset(start, normal, shine.offset), spanOffset(foot, normal, shine.offset), shine.thickness, palette.highlight, shine.alpha)
  for (const fraction of theme.pierSeams) {
    crossbar(lerp(start, end, fraction), halfWidth - seam.inset, seam.thickness, palette.hardware, seam.alpha)
  }
  const collar = lerp(start, end, collarDepth)
  line(start, collar, width + plinth.overhang, palette.face)
  crossbar(collar, halfWidth, plinth.top, palette.edge)
  line(foot, end, (halfWidth + plinth.overhang) * 2, palette.face)
  crossbar(foot, halfWidth + plinth.overhang, plinth.top, palette.edge)
  crossbar(end, halfWidth + plinth.overhang, plinth.base, palette.seam, plinth.baseAlpha)
}

const RAIL_TRIM = {
  shadeWidth: 2.6, shineWidth: 1, shineOffset: 0.72,
  postHalfWidth: 2.8, postThickness: 6, boltThickness: 1.5,
} as const

function appendRail(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette, line: BridgeLinePainter): void {
  const { start, end, distanceSpan } = primitive
  const normal = spanNormal(start, end)
  const { shadeWidth, shineWidth, shineOffset, postHalfWidth, postThickness, boltThickness } = RAIL_TRIM
  line(start, end, shadeWidth, palette.rail, 0.78)
  line(spanOffset(start, normal, shineOffset), spanOffset(end, normal, shineOffset), shineWidth, palette.highlight, 0.88)
  if (!distanceSpan) return
  for (const t of bridgeJointFractions(distanceSpan[0], distanceSpan[1], theme.railSpacing)) {
    const center = lerp(start, end, t)
    line(spanOffset(center, normal, -postHalfWidth), spanOffset(center, normal, postHalfWidth), postThickness, palette.hardware)
    line(spanOffset(center, normal, -shineOffset), spanOffset(center, normal, shineOffset), boltThickness, palette.highlight)
  }
}

function appendBridgeLine(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette,
  { spec, night, line }: { spec: ReturnType<typeof roadColorsForEnvironment>; night: boolean; line: BridgeLinePainter }): void {
  switch (primitive.kind) {
    case 'pillar':
    case 'abutment': appendPier(primitive, theme, palette, line); break
    case 'marking':
      line(primitive.start, primitive.end, primitive.surface === 'street' ? 2.4 : 1.7, hex(night ? spec.nightStripe : spec.stripe), 0.8)
      break
    case 'wall': appendRail(primitive, theme, palette, line); break
  }
}

interface BridgePolygonStyle {
  readonly theme: BridgeTheme
  readonly palette: BridgePalette
  readonly spec: ReturnType<typeof roadColorsForEnvironment>
  readonly environment: TrackEnvironmentId
  readonly night: boolean
  readonly bitmapSurface: boolean
  readonly loopLength: number | undefined
}

const SHADOW_ALPHA = {
  bridge: { day: { 'shadow-soft': 0.20, 'shadow-core': 0.44 }, night: { 'shadow-soft': 0.08, 'shadow-core': 0.17 } },
  jump: { day: { 'shadow-soft': 0.15, 'shadow-core': 0.29 }, night: { 'shadow-soft': 0, 'shadow-core': 0 } },
} as const

function appendBridgeShadow(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, night: boolean, commands: BridgePaintCommand[]): void {
  const { kind, jump, polygon } = primitive
  if (kind !== 'shadow-soft' && kind !== 'shadow-core') return
  const alpha = SHADOW_ALPHA[jump ? 'jump' : 'bridge'][night ? 'night' : 'day'][kind]
  if (alpha > 0) commands.push({ kind: 'fill', polygon, color: 0x050807, alpha })
}

function appendBridgePolygon(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, style: BridgePolygonStyle,
  commands: BridgePaintCommand[], line: BridgeLinePainter): void {
  const { palette, night } = style
  const fill = (color: number, alpha = 1) => commands.push({ kind: 'fill', polygon: primitive.polygon, color, alpha })
  const [faceA, faceB, faceC, faceD] = primitive.polygon
  const faceBand = (start: number, end: number, color: number, alpha: number) => {
    commands.push({ kind: 'fill', polygon: [lerp(faceA, faceD, start), lerp(faceB, faceC, start), lerp(faceB, faceC, end), lerp(faceA, faceD, end)], color, alpha })
  }
  switch (primitive.kind) {
    case 'shadow-soft':
    case 'shadow-core': appendBridgeShadow(primitive, night, commands); break
    case 'side-face':
      fill(palette.face, 0.97)
      // Bright top bevel, directional midface, and a deep underside.
      faceBand(0, 0.14, palette.highlight, night ? 0.46 : 0.72)
      faceBand(0.14, 0.28, palette.edge, 0.48)
      faceBand(0.61, 1, palette.seam, 0.68)
      faceBand(0.83, 1, 0x15161a, 0.57)
      break
    case 'jump-lip': appendJumpMarking(primitive.polygon, style.environment, night, commands); break
    case 'edge': fill(palette.edge); break
    case 'surface': appendBridgeSurface(primitive, style, commands, line); break
  }
}

const APPROACH_PAINT = { center: 0.5, width: 4.5 }

// The flat approach sits between the last curb and the first raised rail.
// Carry both road edges through the transition without laying paint across the lane.
function paintApproachEdges(quad: RoadRibbonQuad, color: number, line: BridgeLinePainter): void {
  const { center, width } = APPROACH_PAINT
  for (const [a, b, c, d] of bridgeRimPolygons(quad, false)) {
    line(lerp(a, d, center), lerp(b, c, center), width, color)
  }
}

function appendBridgeSurface(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, style: BridgePolygonStyle,
  commands: BridgePaintCommand[], line: BridgeLinePainter): void {
  const { palette, spec, environment, night, bitmapSurface, loopLength } = style
  const quad = primitive.roadQuad
  const color = (key: RoadBlendColorKey) => quad?.blend
    ? roadBlendColor(quad.blend, quad.to.distance - quad.from.distance, environment, key)
    : hex(spec[key])
  if (!bitmapSurface) {
    commands.push({ kind: 'fill', polygon: primitive.polygon, color: color(night ? 'nightRoad' : 'road'), alpha: 1 })
    if (quad) appendVectorRoadDetails(commands, primitive.polygon, quad, { environment, night, loopLength })
  }
  if (!quad || primitive.jump) return
  if (primitive.rampApproach) {
    paintApproachEdges(quad, color(night ? 'nightEdge' : 'edge'), line)
    return
  }
  for (const polygon of bridgeRimPolygons(quad)) {
    if (!bitmapSurface) commands.push({ kind: 'fill', polygon, color: palette.edge, alpha: 1 })
    const [innerStart, innerEnd] = polygon
    line(innerStart, innerEnd, 2, palette.seam, 0.74)
  }
}

/** Shared visual commands for Phaser graphics, bitmap overlays and flyover.
 * Bitmap surfaces retain the exact road texture; their base fill and vector
 * road-detail fallback are omitted. The raised rims retain the same trim. */
export function bridgePaintCommands(
  primitive: BridgePrimitive, environment: TrackEnvironmentId, night: boolean,
  bitmapSurface = false, loopLength?: number,
): readonly BridgePaintCommand[] {
  const theme = BRIDGE_THEMES[environment]
  const palette = night ? theme.night : theme.day
  const spec = roadColorsForEnvironment(primitive.surface, environment)
  const commands: BridgePaintCommand[] = []
  const line = (start: Vector2, end: Vector2, width: number, color: number, alpha = 1) => {
    commands.push({ kind: 'line', start, end, width, color, alpha })
  }
  if ('polygon' in primitive) appendBridgePolygon(primitive, { theme, palette, spec, environment, night, bitmapSurface, loopLength }, commands, line)
  else appendBridgeLine(primitive, theme, palette, { spec, night, line })
  return commands
}

export function paintBridgeCanvas(context: CanvasRenderingContext2D, commands: readonly BridgePaintCommand[]): void {
  context.save()
  context.lineCap = 'butt'
  for (const command of commands) {
    const color = `#${command.color.toString(16).padStart(6, '0')}`
    context.globalAlpha = command.alpha
    context.beginPath()
    if (command.kind === 'fill') {
      const [a, b, c, d] = command.polygon
      context.moveTo(a.x, a.y); context.lineTo(b.x, b.y)
      context.lineTo(c.x, c.y); context.lineTo(d.x, d.y)
      context.closePath()
      context.fillStyle = color
      context.fill()
    } else {
      context.moveTo(command.start.x, command.start.y)
      context.lineTo(command.end.x, command.end.y)
      context.lineWidth = command.width
      context.strokeStyle = color
      context.stroke()
    }
  }
  context.restore()
}
