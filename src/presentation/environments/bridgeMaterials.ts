import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { BridgePrimitive } from './bridgePrimitives'
import { roadColorsForEnvironment } from './roadMaterials'
import { environmentRoadStrokes } from './environmentRoadStrokes'
import { roadGradeLight } from './roadGradeTreatment'
import type { RoadRibbonQuad } from './roadRibbonQuads'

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
}

/** Visual kits only: the existing authored road surface is never replaced. */
export const BRIDGE_THEMES = {
  grass: {
    day: { edge: 0x9b8c6b, face: 0x5e624c, support: 0x777b69, rail: 0x855b39, highlight: 0xd0a16a, seam: 0x493d30, hardware: 0x49372b },
    night: { edge: 0x515446, face: 0x303c34, support: 0x444f43, rail: 0x674c37, highlight: 0x9e825e, seam: 0x272c27, hardware: 0x302d27 },
    jointSpacing: 96, railSpacing: 24, jointWidth: 1.4, railWidth: 7,
  },
  desert: {
    day: { edge: 0xd1b07c, face: 0x9c6948, support: 0xb38a5e, rail: 0xcba16d, highlight: 0xf4d3a1, seam: 0x856443, hardware: 0x99744b },
    night: { edge: 0x75624e, face: 0x52453b, support: 0x6c5848, rail: 0x927758, highlight: 0xbba17d, seam: 0x403730, hardware: 0x665440 },
    jointSpacing: 80, railSpacing: 18, jointWidth: 1.5, railWidth: 7,
  },
  cityscape: {
    day: { edge: 0x839298, face: 0x46535b, support: 0x828a88, rail: 0x415b6b, highlight: 0xc7d4d5, seam: 0x252e34, hardware: 0xa68160 },
    night: { edge: 0x485963, face: 0x222f39, support: 0x46565c, rail: 0x344e60, highlight: 0x91a6b0, seam: 0x17242f, hardware: 0x765b46 },
    jointSpacing: 120, railSpacing: 30, jointWidth: 2.2, railWidth: 6,
  },
  'kids-room': {
    day: { edge: 0xc8a46e, face: 0x9b614b, support: 0xb56e48, rail: 0xb94e48, highlight: 0xf6cd74, seam: 0x455975, hardware: 0x3d82af },
    night: { edge: 0x73604e, face: 0x593d43, support: 0x744d40, rail: 0x874b52, highlight: 0xc6a66d, seam: 0x28394f, hardware: 0x376487 },
    jointSpacing: 72, railSpacing: 24, jointWidth: 1.5, railWidth: 7,
  },
} as const satisfies Record<TrackEnvironmentId, BridgeTheme>

export type BridgePaintCommand =
  | { readonly kind: 'fill'; readonly polygon: readonly [Vector2, Vector2, Vector2, Vector2]; readonly color: number; readonly alpha: number }
  | { readonly kind: 'line'; readonly start: Vector2; readonly end: Vector2; readonly width: number; readonly color: number; readonly alpha: number }

function hex(value: string): number { return Number.parseInt(value.slice(1), 16) }

function lerp(a: Vector2, b: Vector2, t: number): Vector2 {
  return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t }
}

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

function appendBridgeLine(primitive: Extract<BridgePrimitive, { start: Vector2 }>, theme: BridgeTheme, palette: BridgePalette,
  { spec, night, line }: { spec: ReturnType<typeof roadColorsForEnvironment>; night: boolean; line: BridgeLinePainter }): void {
  const { start, end } = primitive
  switch (primitive.kind) {
    case 'pillar':
      line(start, end, 11, palette.face, 0.95)
      line(start, end, 6, palette.support, 0.95)
      break
    case 'marking':
      line(start, end, primitive.surface === 'street' ? 2.4 : 1.7, hex(night ? spec.nightStripe : spec.stripe), 0.8)
      break
    case 'wall': {
      line(start, end, theme.railWidth, palette.rail)
      line(start, end, Math.max(1, theme.railWidth - 2), palette.seam, 0.26)
      line(start, end, 1.7, palette.highlight, 0.85)
      const span = primitive.distanceSpan
      const length = Math.hypot(end.x - start.x, end.y - start.y)
      if (!span || length < 0.001) break
      const nx = -(end.y - start.y) / length * (theme.railWidth / 2 - 0.6)
      const ny = (end.x - start.x) / length * (theme.railWidth / 2 - 0.6)
      for (const t of bridgeJointFractions(span[0], span[1], theme.railSpacing)) {
        const p = lerp(start, end, t)
        line({ x: p.x - nx, y: p.y - ny }, { x: p.x + nx, y: p.y + ny }, 2, palette.hardware)
      }
      break
    }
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
    case 'jump-lip': appendJumpMarking(primitive.polygon, night, commands); break
    case 'edge': fill(palette.edge); break
    case 'surface': appendBridgeSurface(primitive, style, commands, line); break
  }
}

const JUMP_PAINT = {
  day: { amber: 0xffbc32, rim: 0xe4e3cd },
  night: { amber: 0xffdb62, rim: 0xa7b6c4 },
  graphite: 0x202125, bevel: 0x696860,
  capDepth: 0.19, rimDepth: 0.025, bevelTop: 0.155, bevelBottom: 0.175,
  stripe: { count: 9, top: 0.035, bottom: 0.15, width: 0.05 },
  center: 0.5, centerOverlap: 0.006,
  firstTip: 0.24, secondTip: 0.56,
  outline: { width: 0.25, top: 0, drop: 0.21, thickness: 0.22, alpha: 0.84 },
  arrow: { width: 0.23, top: 0.04, drop: 0.19, thickness: 0.12, alpha: 1 },
} as const

/** A metal nosing and painted chevrons sit on top of the ramp texture.
 * All coordinates are fractions of the deck footprint, measured back from the lip. */
function appendJumpMarking(
  [a, b, c, d]: RoadRibbonQuad['edge'], night: boolean, commands: BridgePaintCommand[],
): void {
  const at = (across: number, back: number) => lerp(lerp(a, b, across), lerp(d, c, across), back)
  const paint = (color: number, polygon: RoadRibbonQuad['edge'], alpha = 1) =>
    commands.push({ kind: 'fill', color, alpha, polygon })
  const band = (top: number, bottom: number, color: number) =>
    paint(color, [at(0, top), at(1, top), at(1, bottom), at(0, bottom)])
  const { graphite, stripe, center, centerOverlap, outline, arrow } = JUMP_PAINT
  const { amber, rim } = night ? JUMP_PAINT.night : JUMP_PAINT.day
  band(0, JUMP_PAINT.capDepth, graphite)
  band(0, JUMP_PAINT.rimDepth, rim)
  band(JUMP_PAINT.bevelTop, JUMP_PAINT.bevelBottom, JUMP_PAINT.bevel)
  for (let i = 0; i < stripe.count; i++) {
    const x = (i + center) / stripe.count
    paint(amber, [at(x, stripe.top), at(x + stripe.width, stripe.top), at(x, stripe.bottom), at(x - stripe.width, stripe.bottom)])
  }
  for (const tip of [JUMP_PAINT.firstTip, JUMP_PAINT.secondTip]) {
    for (const side of [-1, 1]) {
      // Overlap the halves slightly to prevent a hairline seam on a baked tile.
      const apex = center - side * centerOverlap
      for (const layer of [outline, arrow]) {
        const end = center + side * layer.width
        const top = tip + layer.top
        const tail = top + layer.drop
        paint(layer === outline ? graphite : amber, [
          at(apex, top), at(end, tail), at(end, tail + layer.thickness), at(apex, top + layer.thickness),
        ], layer.alpha)
      }
    }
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
  if (!quad) return
  if (!primitive.rampApproach) appendRailContactShadows(quad.road, palette.seam, line)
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
