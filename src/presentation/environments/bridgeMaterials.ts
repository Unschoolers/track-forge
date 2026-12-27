import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { BRIDGE_PIER_FOOT_RADIUS, bridgeLerp as lerp, type BridgePrimitive, type BridgePaintCommand } from './bridgePrimitives'
import { appendJumpMarking } from './jumpLipMaterials'
import { roadColorsForEnvironment } from './roadMaterials'
import { environmentRoadStrokes } from './environmentRoadStrokes'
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
  readonly jointSpacing: number
  readonly railSpacing: number
  readonly jointWidth: number
  readonly railWidth: number
  readonly pierWidth: number
  readonly pierSeams: readonly number[]
}

/** Visual kits only: the existing authored road surface is never replaced. */
export const BRIDGE_THEMES = {
  grass: {
    day: { edge: 0x9b8c6b, face: 0x5e624c, support: 0x777b69, rail: 0x855b39, highlight: 0xd0a16a, seam: 0x493d30, hardware: 0x49372b },
    night: { edge: 0x515446, face: 0x303c34, support: 0x444f43, rail: 0x674c37, highlight: 0x9e825e, seam: 0x272c27, hardware: 0x302d27 },
    jointSpacing: 96, railSpacing: 24, jointWidth: 1.4, railWidth: 7, pierWidth: 9, pierSeams: [0.42, 0.68],
  },
  desert: {
    day: { edge: 0xd1b07c, face: 0x9c6948, support: 0xb38a5e, rail: 0xcba16d, highlight: 0xf4d3a1, seam: 0x856443, hardware: 0x99744b },
    night: { edge: 0x75624e, face: 0x52453b, support: 0x6c5848, rail: 0x927758, highlight: 0xbba17d, seam: 0x403730, hardware: 0x665440 },
    jointSpacing: 80, railSpacing: 18, jointWidth: 1.5, railWidth: 8, pierWidth: 12, pierSeams: [0.32, 0.56, 0.76],
  },
  cityscape: {
    day: { edge: 0x839298, face: 0x46535b, support: 0x828a88, rail: 0x415b6b, highlight: 0xc7d4d5, seam: 0x252e34, hardware: 0xa68160 },
    night: { edge: 0x485963, face: 0x222f39, support: 0x46565c, rail: 0x344e60, highlight: 0x91a6b0, seam: 0x17242f, hardware: 0x765b46 },
    jointSpacing: 120, railSpacing: 30, jointWidth: 2.2, railWidth: 6, pierWidth: 13, pierSeams: [0.60],
  },
  'kids-room': {
    day: { edge: 0xc8a46e, face: 0x9b614b, support: 0xb56e48, rail: 0xb94e48, highlight: 0xf6cd74, seam: 0x455975, hardware: 0x3d82af },
    night: { edge: 0x73604e, face: 0x593d43, support: 0x744d40, rail: 0x874b52, highlight: 0xc6a66d, seam: 0x28394f, hardware: 0x376487 },
    jointSpacing: 72, railSpacing: 24, jointWidth: 1.5, railWidth: 7, pierWidth: 13, pierSeams: [0.32, 0.64],
  },
} as const satisfies Record<TrackEnvironmentId, BridgeTheme>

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
  plinthStart: 0.83,
  groundShadow: { overhang: 2.5, thickness: 6, alpha: 0.36 },
  lightFace: { offset: 1.8, inset: 4 },
  shine: { offset: 2.8, thickness: 1.2, alpha: 0.5 },
  seam: { inset: 0.25, thickness: 1.3, alpha: 0.72 },
  plinth: { overhang: 1.5, top: 1.7, base: 1.4, baseAlpha: 0.76 },
} as const

function appendPier(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette, line: BridgeLinePainter): void {
  const { start, end } = primitive
  const normal = spanNormal(start, end)
  const width = theme.pierWidth
  const { plinthStart, groundShadow, lightFace, shine, seam, plinth } = PIER_PAINT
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
  line(foot, end, (halfWidth + plinth.overhang) * 2, palette.face)
  crossbar(foot, halfWidth + plinth.overhang, plinth.top, palette.edge)
  crossbar(end, halfWidth + plinth.overhang, plinth.base, palette.seam, plinth.baseAlpha)
}

function appendRail(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette, line: BridgeLinePainter): void {
  const { start, end, distanceSpan } = primitive
  const { railWidth, railSpacing } = theme
  const normal = spanNormal(start, end)
  const half = railWidth / 2
  line(start, end, railWidth, palette.rail)
  line(spanOffset(start, normal, -half + 0.65), spanOffset(end, normal, -half + 0.65), 1.3, palette.seam, 0.85)
  line(spanOffset(start, normal, half - 1.1), spanOffset(end, normal, half - 1.1), 1.5, palette.highlight, 0.90)
  if (!distanceSpan) return
  for (const t of bridgeJointFractions(distanceSpan[0], distanceSpan[1], railSpacing)) {
    const point = lerp(start, end, t)
    line(spanOffset(point, normal, -half + 0.55), spanOffset(point, normal, half - 0.55), 1.85, palette.hardware)
  }
}

function appendBridgeLine(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette,
  { spec, night, line }: { spec: ReturnType<typeof roadColorsForEnvironment>; night: boolean; line: BridgeLinePainter }): void {
  switch (primitive.kind) {
    case 'pillar': appendPier(primitive, theme, palette, line); break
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

function appendBridgePolygon(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, style: BridgePolygonStyle,
  commands: BridgePaintCommand[], line: BridgeLinePainter): void {
  const { palette, night } = style
  const fill = (color: number, alpha = 1) => commands.push({ kind: 'fill', polygon: primitive.polygon, color, alpha })
  const [faceA, faceB, faceC, faceD] = primitive.polygon
  const faceBand = (start: number, end: number, color: number, alpha: number) => {
    commands.push({ kind: 'fill', polygon: [lerp(faceA, faceD, start), lerp(faceB, faceC, start), lerp(faceB, faceC, end), lerp(faceA, faceD, end)], color, alpha })
  }
  switch (primitive.kind) {
    case 'shadow-soft': if (!night) fill(0x050807, 0.15); break
    case 'shadow-core': if (!night) fill(0x050807, 0.29); break
    case 'side-face':
      fill(palette.face, night ? 0.94 : 0.90)
      // Light catches the deck lip; the lower fascia falls into shadow.
      faceBand(0, 0.13, palette.highlight, night ? 0.28 : 0.50)
      faceBand(0.13, 0.25, palette.edge, 0.36)
      faceBand(0.64, 1, palette.seam, night ? 0.40 : 0.28)
      faceBand(0.90, 1, palette.seam, 0.38)
      break
    case 'jump-lip': appendJumpMarking(primitive.polygon, style.environment, night, commands); break
    case 'edge': fill(palette.edge); break
    case 'surface': appendBridgeSurface(primitive, style, commands, line); break
  }
}

function appendBridgeSurface(primitive: Extract<BridgePrimitive, { polygon: readonly Vector2[] }>, style: BridgePolygonStyle,
  commands: BridgePaintCommand[], line: BridgeLinePainter): void {
  const { theme, palette, spec, environment, night, bitmapSurface, loopLength } = style
  const quad = primitive.roadQuad
  if (!bitmapSurface) {
    commands.push({ kind: 'fill', polygon: primitive.polygon, color: hex(night ? spec.nightRoad : spec.road), alpha: 1 })
    if (quad) appendVectorRoadDetails(commands, primitive.polygon, quad, { environment, night, loopLength })
  }
  if (!quad || primitive.rampApproach || primitive.jump) return
  appendRailContactShadows(quad.road, palette.seam, line)
  appendBridgeJoints(quad, theme, palette.seam, line)
}

function appendRailContactShadows([a, b, c, d]: RoadRibbonQuad['road'], seam: number, line: BridgeLinePainter): void {
  for (const t of [0.055, 0.945]) {
    const start = lerp(a, d, t), end = lerp(b, c, t)
    line(start, end, 3.5, seam, 0.26)
    line(start, end, 1.2, seam, 0.22)
  }
}

function appendBridgeJoints(quad: RoadRibbonQuad, theme: BridgeTheme, seam: number, line: BridgeLinePainter): void {
  const [a, b, c, d] = quad.road
  for (const t of bridgeJointFractions(quad.from.distance, quad.to.distance, theme.jointSpacing)) {
    const left = lerp(a, b, t), right = lerp(d, c, t)
    line(lerp(left, right, 0.10), lerp(left, right, 0.90), theme.jointWidth, seam, 0.56)
  }
}

/** Shared visual commands for Phaser graphics, bitmap overlays and flyover.
 * Bitmap surfaces retain the exact road texture; their base fill and vector
 * road-detail fallback are omitted, while the themed joints stay identical. */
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
