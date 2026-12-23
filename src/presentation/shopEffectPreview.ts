import { PAINT_COLORS, type PaintColor } from '@/domain/progression/paintColors'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import { resolveVehicleLightAnchors } from './vehicleArtwork'
import { vehicleSkinBounds } from './vehicleBitmapArt'
import { createVehiclePaintContext } from './vehiclePaintArt'

const REAR_SIDES = [-1, 1] as const

interface TrailLayout {
  readonly left: number
  readonly wheelX: number
  readonly height: number
  readonly halfTrack: number
}

type RearSide = typeof REAR_SIDES[number]

/** Paint a static effect behind the original car image, which faces right. */
export function withShopEffectPreview(vehicle: HTMLCanvasElement, appearance: ShopAppearance): HTMLCanvasElement {
  const { streaks, smoke, lightTrails } = appearance
  if ((!streaks && !smoke && !lightTrails) || !vehicle.width || !vehicle.height) return vehicle

  const padding = Math.ceil(vehicle.width * .34)
  const context = createVehiclePaintContext(vehicle.width + padding, vehicle.height)
  const trail = trailLayout(vehicle, appearance, padding)
  if (smoke) paintSmoke(context, trail, smoke)
  if (streaks) paintStreaks(context, trail, streaks)
  if (lightTrails) paintLightTrails(context, vehicle, appearance, padding, lightTrails)
  context.drawImage(vehicle, padding, 0)
  return context.canvas
}

function trailLayout(vehicle: HTMLCanvasElement, appearance: ShopAppearance, padding: number): TrailLayout {
  const bounds = vehicleSkinBounds(appearance.car, appearance.skin)
  // The race effects use rear wheel contacts at x = -10 and y = ±7 in car space.
  const rear = Math.max(.16, Math.min(.34, (-10 - bounds.x) / bounds.width))
  const halfTrack = vehicle.height * Math.max(.16, Math.min(.30, 7 / bounds.height))
  const left = Math.min(vehicle.height * .11, padding * .24)
  return { left, wheelX: padding + rear * vehicle.width, height: vehicle.height, halfTrack }
}

function rearWheelY({ height, halfTrack }: TrailLayout, side: RearSide): number {
  return height * .5 + halfTrack * side
}

function withAlpha(swatch: string, opacity: number): string {
  return swatch + Math.round(opacity * 255).toString(16).padStart(2, '0')
}

function traceStreak(context: CanvasRenderingContext2D, trail: TrailLayout, side: RearSide, offset = 0): void {
  const { wheelX, left, height } = trail
  const y = rearWheelY(trail, side) + offset
  // Both tracks curve in the same direction, as they would in one slide.
  traceTrail(context, wheelX, left, y, height * (.105 + side * .015))
}

function traceTrail(context: CanvasRenderingContext2D, start: number, left: number, y: number, bend: number): void {
  const travel = start - left
  context.beginPath()
  context.moveTo(start, y)
  context.bezierCurveTo(start - travel * .32, y - bend * .2, left + travel * .26, y + bend, left, y + bend * .8)
  context.stroke()
}

function trailGradient(context: CanvasRenderingContext2D, left: number, start: number, color: string, opacity: number): CanvasGradient {
  const gradient = context.createLinearGradient(left, 0, start, 0)
  gradient.addColorStop(0, withAlpha(color, 0))
  gradient.addColorStop(.25, withAlpha(color, opacity * .36))
  gradient.addColorStop(.72, withAlpha(color, opacity))
  gradient.addColorStop(1, withAlpha(color, opacity * .86))
  return gradient
}

function paintStreaks(context: CanvasRenderingContext2D, trail: TrailLayout, paint: PaintColor): void {
  const color = PAINT_COLORS[paint].swatch
  const { height } = trail
  context.save()
  context.lineCap = 'round'

  context.lineWidth = height * .068
  context.strokeStyle = trailGradient(context, trail.left, trail.wheelX, color, .20)
  for (const side of REAR_SIDES) traceStreak(context, trail, side)

  context.lineWidth = height * .031
  context.strokeStyle = trailGradient(context, trail.left, trail.wheelX, color, .92)
  for (const side of REAR_SIDES) traceStreak(context, trail, side)

  context.lineWidth = height * .009
  context.strokeStyle = trailGradient(context, trail.left, trail.wheelX, '#fff4df', .57)
  context.setLineDash([height * .025, height * .023, height * .012, height * .034])
  for (const side of REAR_SIDES) {
    context.lineDashOffset = side * height * .022
    traceStreak(context, trail, side, side * height * .008)
  }
  context.restore()
}

/** Continuous tapered light ribbons use the authored rear lamps, not wheel contacts. */
function paintLightTrails(context: CanvasRenderingContext2D, vehicle: HTMLCanvasElement,
  appearance: ShopAppearance, padding: number, paint: PaintColor): void {
  const { width, height } = vehicle
  const bounds = vehicleSkinBounds(appearance.car, appearance.skin)
  const { taillights } = resolveVehicleLightAnchors(appearance.car, appearance.skin)
  const color = PAINT_COLORS[paint].swatch
  const layers = [
    { width: .105, color, opacity: .20 },
    { width: .045, color, opacity: .96 },
    { width: .014, color: '#f7f8fa', opacity: .88 },
  ]
  const left = Math.min(height * .11, padding * .24)
  context.save()
  context.lineCap = 'round'
  for (const lamp of taillights) {
    const x = padding + (lamp.x - bounds.x) / bounds.width * width
    const y = (lamp.y - bounds.y) / bounds.height * height
    const bend = Math.min(height * .14, (height - y) * .55)
    for (const layer of layers) {
      context.lineWidth = height * layer.width
      context.strokeStyle = trailGradient(context, left, x, layer.color, layer.opacity)
      traceTrail(context, x, left, y, bend)
    }
  }
  context.restore()
}

interface SmokeLobe {
  readonly distance: number
  readonly radius: number
  readonly sway: number
  readonly opacity: number
  readonly stretch: number
}

/** Larger, cooler wisps drift outward as the plume recedes from the wheels. */
const SMOKE_LOBES: readonly SmokeLobe[] = [
  { distance: .92, radius: .098, sway: .10, opacity: .17, stretch: 1.55 },
  { distance: .79, radius: .139, sway: .06, opacity: .25, stretch: 1.36 },
  { distance: .67, radius: .147, sway: -.10, opacity: .32, stretch: 1.43 },
  { distance: .53, radius: .126, sway: .02, opacity: .41, stretch: 1.48 },
  { distance: .39, radius: .109, sway: .075, opacity: .47, stretch: 1.40 },
  { distance: .24, radius: .088, sway: -.036, opacity: .52, stretch: 1.55 },
  { distance: .13, radius: .070, sway: .008, opacity: .48, stretch: 1.38 },
]

function paintSmoke(context: CanvasRenderingContext2D, trail: TrailLayout, paint: PaintColor): void {
  const swatch = PAINT_COLORS[paint].swatch
  for (const lobe of SMOKE_LOBES) {
    for (const side of REAR_SIDES) paintSmokeLobe(context, trail, lobe, side, swatch)
  }
}

function paintSmokeLobe(context: CanvasRenderingContext2D, trail: TrailLayout, lobe: SmokeLobe, side: RearSide, swatch: string): void {
  const { height, wheelX, left } = trail
  const { distance, radius, opacity, stretch, sway } = lobe
  const size = height * radius * 1.32
  const x = wheelX - (wheelX - left) * distance
  const driftY = rearWheelY(trail, side) + height * (sway * side * .42 + distance * .05)
  const gutter = size * 1.12
  const y = Math.max(gutter, Math.min(height - gutter, driftY))
  context.save()
  context.translate(x, y)
  context.rotate(.14 * side)
  context.scale(stretch, 1)

  const gradient = context.createRadialGradient(-size * .18, -size * .24, 0, 0, 0, size)
  gradient.addColorStop(0, withAlpha(swatch, opacity * 1.55))
  gradient.addColorStop(.42, withAlpha(swatch, opacity * 1.22))
  gradient.addColorStop(.72, withAlpha(swatch, opacity * .42))
  gradient.addColorStop(.88, withAlpha('#d1deed', opacity * .14))
  gradient.addColorStop(1, withAlpha(swatch, 0))
  context.fillStyle = gradient
  context.fillRect(-size, -size, size * 2, size * 2)
  // Offset a cooler, translucent edge above the main plume.
  const wisp = context.createRadialGradient(0, -size * .34, 0, 0, -size * .34, size * .6)
  wisp.addColorStop(0, withAlpha('#f2f6ff', opacity * .58))
  wisp.addColorStop(1, withAlpha('#f2f6ff', 0))
  context.fillStyle = wisp
  context.fillRect(-size, -size, size * 2, size * 2)
  context.restore()
}
