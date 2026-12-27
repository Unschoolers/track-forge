import type { Vector2 } from '@/domain/model'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { bridgeLerp, type BridgePaintCommand, type BridgePolygonPrimitive } from './bridgePrimitives'

interface LipPalette {
  readonly face: number
  readonly highlight: number
  readonly tread: number
  readonly paint: number
  readonly shadow: number
}

interface LipMaterial {
  readonly day: LipPalette
  readonly night: LipPalette
  readonly depth: number
  readonly grip: { readonly count: number; readonly halfWidth: number; readonly skew: number }
}

const LIP_MATERIALS = {
  grass: {
    day: { face: 0x76513a, highlight: 0xf0bd84, tread: 0xc89664, paint: 0xffdb83, shadow: 0x2e2523 },
    night: { face: 0x574135, highlight: 0xe8b88e, tread: 0x9f795a, paint: 0xffd58c, shadow: 0x241e24 },
    depth: 0.17, grip: { count: 11, halfWidth: 0.016, skew: 0 },
  },
  desert: {
    day: { face: 0xa4684d, highlight: 0xfbd8ad, tread: 0xcfa075, paint: 0xffe4a4, shadow: 0x453028 },
    night: { face: 0x725246, highlight: 0xeabb82, tread: 0x9c836a, paint: 0xf8dc9f, shadow: 0x2d2527 },
    depth: 0.21, grip: { count: 7, halfWidth: 0.029, skew: 0.017 },
  },
  cityscape: {
    day: { face: 0x465a68, highlight: 0xd6e5ed, tread: 0xffbd4c, paint: 0xffcb62, shadow: 0x212632 },
    night: { face: 0x304557, highlight: 0xc6dff5, tread: 0xdf9b37, paint: 0xffda79, shadow: 0x182432 },
    depth: 0.18, grip: { count: 9, halfWidth: 0.028, skew: 0.025 },
  },
  'kids-room': {
    day: { face: 0xc74e42, highlight: 0xffb692, tread: 0xea8262, paint: 0xffeabb, shadow: 0x462e50 },
    night: { face: 0x994d59, highlight: 0xffbaa5, tread: 0xc58182, paint: 0xffdbab, shadow: 0x30273e },
    depth: 0.23, grip: { count: 5, halfWidth: 0.047, skew: 0 },
  },
} as const satisfies Record<TrackEnvironmentId, LipMaterial>

const LIP_PAINT = {
  edge: { rearShadow: 0.04, rearAlpha: 0.64, highlight: 0.037, bevel: 0.032, bevelAlpha: 0.7 },
  gripInsets: { front: 0.059, back: 0.045 },
  chevron: {
    width: 0.23, centerOverlap: 0.006,
    shadow: { offset: 0, depth: 0.20, thickness: 0.17, alpha: 0.82 },
    paint: { offset: 0.025, depth: 0.20, thickness: 0.095, alpha: 1 },
  },
  chevronTips: [0.29, 0.60],
} as const

type LipPolygon = BridgePolygonPrimitive['polygon']
type LipPoint = (across: number, back: number) => Vector2
type LipFill = (polygon: LipPolygon, color: number, alpha?: number) => void

function appendLipTread(at: LipPoint, paint: LipFill, { depth, grip }: LipMaterial, palette: LipPalette): void {
  const band = (top: number, bottom: number, color: number, alpha = 1) =>
    paint([at(0, top), at(1, top), at(1, bottom), at(0, bottom)], color, alpha)
  const { edge, gripInsets } = LIP_PAINT
  band(depth, depth + edge.rearShadow, palette.shadow, edge.rearAlpha)
  band(0, depth, palette.face)
  band(0, edge.highlight, palette.highlight)
  band(depth - edge.bevel, depth, palette.shadow, edge.bevelAlpha)
  const { count, halfWidth, skew } = grip
  for (let slot = 0; slot < count; slot++) {
    const center = (slot + 0.5) / count
    // Alternating short patches suggest worn, irregular sandstone.
    const top = gripInsets.front + (slot % 2) * skew / 2
    const bottom = depth - gripInsets.back
    paint([
      at(center - halfWidth + skew, top), at(center + halfWidth + skew, top),
      at(center + halfWidth - skew, bottom), at(center - halfWidth - skew, bottom),
    ], palette.tread)
  }
}

function appendLipChevron(at: LipPoint, paint: LipFill, tip: number, palette: LipPalette): void {
  const { width, centerOverlap, shadow, paint: arrow } = LIP_PAINT.chevron
  for (const side of [-1, 1]) {
    const center = 0.5 - side * centerOverlap
    const wing = 0.5 + side * width
    for (const layer of [shadow, arrow]) {
      const top = tip + layer.offset
      const tail = top + layer.depth
      paint([
        at(center, top), at(wing, tail),
        at(wing, tail + layer.thickness), at(center, top + layer.thickness),
      ], layer === shadow ? palette.shadow : palette.paint, layer.alpha)
    }
  }
}

/** All depth is measured back from the canonical takeoff edge. */
export function appendJumpMarking(
  [a, b, c, d]: LipPolygon, environment: TrackEnvironmentId, night: boolean, commands: BridgePaintCommand[],
): void {
  const material = LIP_MATERIALS[environment]
  const palette = night ? material.night : material.day
  const at: LipPoint = (across, back) => bridgeLerp(bridgeLerp(a, b, across), bridgeLerp(d, c, across), back)
  const paint: LipFill = (polygon, color, alpha = 1) => commands.push({ kind: 'fill', polygon, color, alpha })
  appendLipTread(at, paint, material, palette)
  for (const tip of LIP_PAINT.chevronTips) appendLipChevron(at, paint, tip, palette)
}
