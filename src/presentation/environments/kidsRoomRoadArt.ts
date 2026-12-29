import type { SurfaceId } from '@/domain/model'
import { ROAD_GEOMETRY } from '@/domain/config'
import { createArtCanvas } from './meadowBitmapArt'
import { kidsRoomRoadOpacity, roadColorsForEnvironment } from './roadMaterials'

const HALF = .5
const FULL_TURN = Math.PI / HALF
const ROAD_HALF_WIDTH = ROAD_GEOMETRY.surfaceWidth * HALF
const TINT = { street: .74, dirt: .44, ice: .62 }
const PALETTE = {
  day: {
    shadow: 'rgba(15,12,22,.40)', binding: '#303034', tape: '#e3d0a9', tapeLip: '#f5e4bb', stitch: '#735b48',
    pulp: '#87603d', fibers: '#e2b981', foilEdge: 'rgba(35,92,120,.78)', foil: '#7ff0fc', innerRail: '#b7f2fa',
  },
  night: {
    shadow: 'rgba(10,7,19,.52)', binding: '#1d1b30', tape: '#a59a89', tapeLip: '#ccbfb1', stitch: '#4a4055',
    pulp: '#624331', fibers: '#aa825d', foilEdge: 'rgba(27,48,86,.82)', foil: '#58cbe8', innerRail: '#85d6ed',
  },
} as const
const SIDES = [-1, 1] as const
const TAPE = {
  shadow: { inner: 31.4, outer: 40.2 },
  binding: { inner: 31.4, outer: 38.8 },
  fabric: { inner: 33.8, outer: 38.1 },
  lip: { inner: 37.6, outer: 38.3 },
  stitch: { count: 48, inner: 34.5, outer: 37.3, width: .55, slant: .14 },
}
const KRAFT = {
  radius: 36.3, samples: 150,
  folds: { frequency: 6, amplitude: 1.55 },
  teeth: { frequency: 17, amplitude: 1.19 },
  fibers: { frequency: 38, amplitude: .55 },
  shadow: { inner: -2.7, outer: 2.3 },
  pulp: { inner: -3.2, outer: 1 },
  rim: { inner: -.65, outer: .75 },
}
const FILM = {
  shadow: { inner: 30.8, outer: 39.8 },
  binding: { inner: 31.8, outer: 38.1 },
  innerRail: { inner: 32.4, outer: 33.55 },
  outerRail: { inner: 35.85, outer: 37.7 },
  sheen: [
    { offset: 0, color: 'rgba(74,163,198,0)' },
    { offset: .16, color: 'rgba(217,252,255,.74)' },
    { offset: .25, color: 'rgba(113,200,222,.17)' },
    { offset: .53, color: 'rgba(224,254,255,0)' },
    { offset: .74, color: 'rgba(224,254,255,.51)' },
    { offset: .83, color: 'rgba(54,123,176,.2)' },
    { offset: 1, color: 'rgba(54,123,176,0)' },
  ],
}
const adaptiveStrips = new WeakMap<HTMLCanvasElement, HTMLCanvasElement>()

type RoadStrip = {
  readonly canvas: HTMLCanvasElement
  readonly context: CanvasRenderingContext2D
  readonly scale: number
  readonly middle: number
}
type RoadEdgeStyle = typeof PALETTE.day | typeof PALETTE.night
type EdgeBand = { readonly inner: number; readonly outer: number }

function paintBand({ canvas, context, middle, scale }: RoadStrip, side: number, { inner, outer }: EdgeBand, color: string): void {
  context.fillStyle = color
  const from = middle + side * inner * scale
  const to = middle + side * outer * scale
  context.fillRect(Math.min(from, to), 0, Math.abs(to - from), canvas.height)
}

function paintStitches({ canvas, context, middle, scale }: RoadStrip, side: number, colors: RoadEdgeStyle): void {
  const { count, inner, outer, width, slant } = TAPE.stitch
  const step = canvas.height / count
  const from = middle + side * inner * scale
  const to = middle + side * outer * scale
  context.lineWidth = width * scale
  context.strokeStyle = colors.stitch
  context.beginPath()
  for (let index = 0; index < count; index++) {
    const y = (index + HALF) * step
    context.moveTo(from, y - step * slant)
    context.lineTo(to, y + step * slant)
  }
  context.stroke()
}

function paintTape(strip: RoadStrip, colors: RoadEdgeStyle): void {
  for (const side of SIDES) {
    paintBand(strip, side, TAPE.shadow, colors.shadow)
    paintBand(strip, side, TAPE.binding, colors.binding)
    paintBand(strip, side, TAPE.fabric, colors.tape)
    paintBand(strip, side, TAPE.lip, colors.tapeLip)
    paintStitches(strip, side, colors)
  }
}

// The angular fiber bundles meet at the wrap and differ on opposite edges.
function tornReach(t: number, side: number): number {
  const phase = FULL_TURN * t
  const { radius, folds, teeth, fibers } = KRAFT
  return radius + Math.sin(phase * folds.frequency + side) * folds.amplitude +
    Math.sin(phase * teeth.frequency - side) * teeth.amplitude + Math.sin(phase * fibers.frequency) * fibers.amplitude
}

function traceTornEdge({ canvas, context, middle, scale }: RoadStrip, side: number, inset: number, reverse = false): void {
  const steps = KRAFT.samples
  for (let index = 0; index <= steps; index++) {
    const t = (reverse ? steps - index : index) / steps
    context.lineTo(middle + side * (tornReach(t, side) + inset) * scale, t * canvas.height)
  }
}

function paintTornBand(strip: RoadStrip, side: number, { inner, outer }: EdgeBand, color: string): void {
  const { context } = strip
  context.beginPath()
  traceTornEdge(strip, side, inner)
  traceTornEdge(strip, side, outer, true)
  context.closePath()
  context.fillStyle = color
  context.fill()
}

function paintPaper(strip: RoadStrip, colors: RoadEdgeStyle): void {
  for (const side of SIDES) {
    paintTornBand(strip, side, KRAFT.shadow, colors.shadow)
    paintTornBand(strip, side, KRAFT.pulp, colors.pulp)
    paintTornBand(strip, side, KRAFT.rim, colors.fibers)
  }
}

function paintFilm(strip: RoadStrip, colors: RoadEdgeStyle): void {
  for (const side of SIDES) {
    paintBand(strip, side, FILM.shadow, colors.shadow)
    paintBand(strip, side, FILM.binding, colors.foilEdge)
    paintBand(strip, side, FILM.innerRail, colors.innerRail)
    paintBand(strip, side, FILM.outerRail, colors.foil)
  }
}

function paintFilmSheen({ canvas, context }: RoadStrip): void {
  const sheen = context.createLinearGradient(0, 0, canvas.width, 0)
  for (const { offset, color } of FILM.sheen) sheen.addColorStop(offset, color)
  context.fillStyle = sheen
  context.fillRect(0, 0, canvas.width, canvas.height)
}

function maskRoadBody(strip: RoadStrip, surface: SurfaceId, night: boolean): void {
  const { canvas, context, middle, scale } = strip
  context.globalCompositeOperation = 'destination-in'
  context.globalAlpha = kidsRoomRoadOpacity(surface, night)
  context.fillStyle = '#fff'
  if (surface === 'dirt') {
    context.beginPath()
    traceTornEdge(strip, 1, 0)
    traceTornEdge(strip, -1, 0, true)
    context.closePath()
    context.fill()
  } else {
    const half = ROAD_HALF_WIDTH * scale
    context.fillRect(middle - half, 0, half / HALF, canvas.height)
  }
  context.globalAlpha = 1
  context.globalCompositeOperation = 'source-over'
}

const EDGE_PAINTERS = { street: paintTape, dirt: paintPaper, ice: paintFilm }

/** Art is cached by its original day or night swatch. Alpha exposes the actual
 * terrain behind the ribbon, including brush paint and raised carpet piles. */
export function kidsRoomRoadStrip(source: HTMLCanvasElement, surface: SurfaceId, night: boolean): HTMLCanvasElement {
  const cached = adaptiveStrips.get(source)
  if (cached) return cached
  const strip = { ...createArtCanvas(source.width, source.height), scale: source.width / ROAD_GEOMETRY.edgeWidth, middle: source.width * HALF }
  const { canvas, context } = strip
  context.drawImage(source, 0, 0)
  const colors = roadColorsForEnvironment(surface, 'kids-room')
  context.fillStyle = night ? colors.nightRoad : colors.road
  context.globalAlpha = TINT[surface]
  context.fillRect(0, 0, canvas.width, canvas.height)
  context.globalAlpha = 1
  if (surface === 'ice') paintFilmSheen(strip)
  maskRoadBody(strip, surface, night)
  EDGE_PAINTERS[surface](strip, PALETTE[night ? 'night' : 'day'])
  adaptiveStrips.set(source, canvas)
  return canvas
}
