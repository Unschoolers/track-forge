import { raisedCutout } from '../raisedCutout'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow, zoneMaterialColor } from '../zoneArtMaterials'

interface Deck {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface Station {
  readonly roof: Deck
  readonly paint: string
  readonly train: string
  readonly cars: readonly Car[]
  readonly awning: Deck
  readonly signalX: number
  readonly lamps: readonly { readonly x: number }[]
}

interface Car {
  readonly kind: 'coal' | 'passenger' | 'crate'
  readonly x: number
  readonly w: number
  readonly color: string
}

export const CONFIGURATIONS = [
  {
    roof: { x: -34, y: -35, w: 53, h: 29 }, paint: '#a64538', train: '#b73931',
    cars: [{ kind: 'coal', x: -38, w: 20, color: '#8a613b' }, { kind: 'passenger', x: -15, w: 25, color: '#67834a' }],
    awning: { x: -39, y: -9, w: 74, h: 13 }, signalX: -41, lamps: [{ x: -30 }, { x: 2 }, { x: 33 }],
  },
  {
    roof: { x: -8, y: -34, w: 46, h: 31 }, paint: '#417b7f', train: '#448e70',
    cars: [{ kind: 'crate', x: -38, w: 20, color: '#b88949' }, { kind: 'coal', x: -15, w: 25, color: '#876947' }],
    awning: { x: -30, y: -7, w: 69, h: 12 }, signalX: 40, lamps: [{ x: -28 }, { x: -1 }, { x: 28 }],
  },
  {
    roof: { x: -33, y: -35, w: 67, h: 26 }, paint: '#ad7846', train: '#2f638a',
    cars: [{ kind: 'passenger', x: -41, w: 27, color: '#a2473e' }, { kind: 'passenger', x: -11, w: 21, color: '#ae994f' }],
    awning: { x: -37, y: -12, w: 73, h: 15 }, signalX: -41, lamps: [{ x: -32 }, { x: 0 }, { x: 32 }],
  },
  {
    roof: { x: -37, y: -33, w: 43, h: 27 }, paint: '#526682', train: '#91653f',
    cars: [{ kind: 'crate', x: -29, w: 13, color: '#9e6150' }, { kind: 'crate', x: -13, w: 23, color: '#b78757' }],
    awning: { x: -40, y: -8, w: 81, h: 10 }, signalX: 40, lamps: [{ x: -35 }, { x: 5 }, { x: 34 }],
  },
] as const satisfies readonly Station[]

const HALF = .5
const PLATFORM = { x: -45, y: -38, w: 90, h: 59 }
const PLATFORM_SHADOW = { x: 4, y: 2, rx: 56, ry: 57, alpha: .49 }
const DECK_EDGE = { face: '#69412c', warning: '#f2bf76', warningY: 17, depth: 2.4, lip: 1.3 }
const PLANKS = { width: 4.3, line: .55, grain: .32, seamCycle: 5, seamSpacing: 7 }
const ROOF_EDGE = { seamWidth: .7, pitch: 11.5, rim: 1.25 }
const LIFT = { roof: 10.5, awning: 5.8, ridge: 2.5, sign: 1.9, train: 3.3, boiler: 4.4, funnel: 3.1 }
const RIDGE = { rise: .4, inset: 1.7, width: 2.8, radius: 1.4 }
const ROOF_STOPS = [
  { at: 0, slope: .92 }, { at: .25, slope: .6 }, { at: .48, slope: .27 },
  { at: .65, slope: 0 }, { at: .84, slope: -.62 }, { at: 1, slope: -.94 },
]

function drawPlatform(ctx: CanvasRenderingContext2D, night: boolean): void {
  const area = PLATFORM
  softArtShadow(ctx, PLATFORM_SHADOW, night, PLATFORM_SHADOW.alpha)
  ctx.fillStyle = flatArtColor(DECK_EDGE.face, night)
  ctx.fillRect(area.x, area.y + DECK_EDGE.depth, area.w, area.h)
  ctx.fillStyle = reliefFill(ctx, { x: 0, y: 0, rx: area.w * HALF, ry: area.h * HALF }, { albedo: '#ce9c64', finish: 'matte' }, night)
  ctx.fillRect(area.x, area.y, area.w, area.h)
  for (let offset = PLANKS.width; offset < area.h; offset += PLANKS.width) {
    const y = area.y + offset
    const knot = area.x + (offset % PLANKS.seamCycle) * PLANKS.seamSpacing + PLANKS.seamSpacing
    const grainWidth = area.w - (knot - area.x) - PLANKS.seamSpacing
    ctx.fillStyle = flatArtColor('#a1714c', night)
    ctx.fillRect(area.x, y, area.w, PLANKS.line)
    ctx.fillRect(knot, y - PLANKS.width, PLANKS.line, PLANKS.width)
    ctx.fillStyle = flatArtColor('#dcae77', night)
    ctx.fillRect(knot, y - PLANKS.width * HALF, grainWidth, PLANKS.grain)
  }
  ctx.fillStyle = flatArtColor(DECK_EDGE.warning, night)
  ctx.fillRect(area.x, DECK_EDGE.warningY, area.w, DECK_EDGE.lip)
}

function drawRoofRidge(ctx: CanvasRenderingContext2D, roof: Deck, color: string, night: boolean): void {
  const { x, y, w, h } = roof
  const centerY = y + h * RIDGE.rise
  const ridge = new Path2D()
  ridge.roundRect(x + RIDGE.inset, centerY - RIDGE.radius, w - RIDGE.inset - RIDGE.inset, RIDGE.width, RIDGE.radius)
  ctx.fillStyle = reliefFill(ctx, { x: x + w * HALF, y: centerY, rx: w * HALF, ry: RIDGE.radius }, { albedo: color, finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.ridge, night, () => ctx.fill(ridge))
}

function drawBarrelRoof(ctx: CanvasRenderingContext2D, roof: Deck, color: string, elevation: number, night: boolean): void {
  const { x, y, w, h } = roof
  const edge = ROOF_EDGE
  const curve = ctx.createLinearGradient(x, y, x, y + h)
  for (const { at, slope } of ROOF_STOPS) {
    const rgb = zoneMaterialColor({ albedo: color, finish: 'matte' }, { x: 0, y: slope }, night)
    curve.addColorStop(at, `rgb(${rgb.join(' ')})`)
  }
  ctx.fillStyle = curve
  raisedCutout(ctx, elevation, night, () => ctx.fillRect(x, y, w, h))
  ctx.fillStyle = flatArtColor('#d9a278', night)
  ctx.fillRect(x, y, w, edge.rim)
  ctx.fillStyle = flatArtColor('#563d3a', night)
  ctx.fillRect(x, y + h - edge.rim, w, edge.rim)
  ctx.globalAlpha = .45
  for (let rib = x + edge.pitch; rib < x + w; rib += edge.pitch) ctx.fillRect(rib, y, edge.seamWidth, h)
  ctx.globalAlpha = 1
  drawRoofRidge(ctx, roof, color, night)
}

const STATION_SIGN = { w: 24, h: 5, radius: 1.1, letters: 'DEPOT', day: '#fff0c4', night: '#ffd77c', font: 'bold 4px sans-serif' }
const PLATFORM_LAMP = { y: 10, radius: 1.7, reach: 8.5, frame: 2.5 }

function drawDepot(ctx: CanvasRenderingContext2D, station: Station, night: boolean): void {
  drawBarrelRoof(ctx, station.roof, station.paint, LIFT.roof, night)
  const { x, y, w, h } = station.awning
  const signX = x + w * HALF
  const signY = y + h * HALF
  drawBarrelRoof(ctx, station.awning, '#a77a50', LIFT.awning, night)
  ctx.fillStyle = flatArtColor('#554332', night)
  const sign = new Path2D()
  sign.roundRect(signX - STATION_SIGN.w * HALF, signY - STATION_SIGN.h * HALF, STATION_SIGN.w, STATION_SIGN.h, STATION_SIGN.radius)
  raisedCutout(ctx, LIFT.sign, night, () => ctx.fill(sign))
  ctx.fillStyle = night ? STATION_SIGN.night : STATION_SIGN.day
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.font = STATION_SIGN.font
  ctx.fillText(STATION_SIGN.letters, signX, signY)
  for (const lamp of station.lamps) drawPlatformLamp(ctx, lamp.x, night)
}

function drawPlatformLamp(ctx: CanvasRenderingContext2D, x: number, night: boolean): void {
  const { y, radius, reach, frame } = PLATFORM_LAMP
  if (night) {
    const glow = ctx.createRadialGradient(x, y, radius, x, y, reach)
    glow.addColorStop(0, 'rgba(255,190,96,.73)')
    glow.addColorStop(1, 'rgba(255,155,63,0)')
    fillArtEllipse(ctx, { x, y, rx: reach, ry: reach }, glow)
  }
  fillArtEllipse(ctx, { x, y, rx: frame, ry: frame }, flatArtColor('#564739', night))
  fillArtEllipse(ctx, { x, y, rx: radius, ry: radius }, night ? '#fff0a8' : '#eec576')
}

const TRACK = { x: -47, w: 94, y: 21, h: 23, rail: 1.65, tie: 3.1, pitch: 6.1, rails: { rear: 26.4, front: 39.1 } }
const TRACK_CONTACT = { x: 2, y: 37, rx: 51, ry: 12, alpha: .43 }

function drawRails(ctx: CanvasRenderingContext2D, night: boolean): void {
  softArtShadow(ctx, TRACK_CONTACT, night, TRACK_CONTACT.alpha)
  const { x, y, w, h, pitch, tie, rail } = TRACK
  const bed = ctx.createLinearGradient(0, y, 0, y + h)
  bed.addColorStop(0, flatArtColor('#9b5f3b', night))
  bed.addColorStop(HALF, flatArtColor('#d4925b', night))
  bed.addColorStop(1, flatArtColor('#976640', night))
  ctx.fillStyle = bed
  ctx.fillRect(x, y, w, h)
  ctx.fillStyle = flatArtColor('#784b32', night)
  for (let tieX = x + tie; tieX + tie < x + w; tieX += pitch) ctx.fillRect(tieX, y, tie, h)
  for (const railY of Object.values(TRACK.rails)) {
    ctx.fillStyle = flatArtColor('#424b54', night)
    ctx.fillRect(x, railY, w, rail + rail)
    ctx.fillStyle = flatArtColor('#c5d0be', night)
    ctx.fillRect(x, railY, w, rail)
  }
}

const TRAIN_Y = 33
const TRAIN_RIM = 1
const WHEEL_GAUGE_RADIUS = 5
const ENGINE = { x: 12, y: 27, w: 27, h: 12 }
const ENGINE_WHEELS = [{ x: 17, radius: 3.4 }, { x: 24, radius: 3.4 }, { x: 34, radius: 2.7 }]
const BOILER = { x: 31, y: TRAIN_Y, rx: 10, ry: 5 }
const FUNNEL = { x: 35, y: TRAIN_Y, rx: 3.5, ry: 3.5, mouth: 1.9 }
const CAB = { x: 14, y: 26, w: 10, h: 14 }
const SMOKE_OPACITY = .76
const SMOKE = [
  { x: 34, y: 28, rx: 2.5, ry: 2.3 }, { x: 31, y: 25, rx: 3.4, ry: 2.9 },
  { x: 27, y: 21, rx: 4.2, ry: 3.1 }, { x: 22, y: 17.5, rx: 5, ry: 3.7 },
]

function trainBody(ctx: CanvasRenderingContext2D, area: Deck, color: string, night: boolean): void {
  const { x, y, w, h } = area
  const top = { x: x + w * HALF, y: y + h * HALF, rx: w * HALF, ry: h * HALF }
  ctx.fillStyle = flatArtColor('#382c2b', night)
  ctx.fillRect(x, y - TRAIN_RIM, w, h + TRAIN_RIM + TRAIN_RIM)
  ctx.fillStyle = reliefFill(ctx, top, { albedo: color, finish: 'skin' }, night)
  raisedCutout(ctx, LIFT.train, night, () => ctx.fillRect(x, y, w, h))
  ctx.fillStyle = flatArtColor('#d0a363', night)
  ctx.fillRect(x, y, w, 1)
}

const ENGINE_LAMP = { x: 40, y: TRAIN_Y, rx: 1.7, ry: 2.4 }
const HEADLIGHT_POOL = { x: 44, y: TRAIN_Y, rx: 10, ry: 5.5 }

function drawEngineLamp(ctx: CanvasRenderingContext2D, night: boolean): void {
  if (night) {
    const lamp = ctx.createRadialGradient(ENGINE_LAMP.x, ENGINE_LAMP.y, ENGINE_LAMP.rx, HEADLIGHT_POOL.x, HEADLIGHT_POOL.y, HEADLIGHT_POOL.rx)
    lamp.addColorStop(0, 'rgba(255,215,126,.65)')
    lamp.addColorStop(1, 'rgba(255,195,84,0)')
    fillArtEllipse(ctx, HEADLIGHT_POOL, lamp)
  }
  fillArtEllipse(ctx, ENGINE_LAMP, night ? '#fff3b4' : '#fdd481')
}

function drawEngine(ctx: CanvasRenderingContext2D, color: string, night: boolean): void {
  const rubber = flatArtColor('#423331', night)
  for (const { x, radius } of ENGINE_WHEELS) {
    fillArtEllipse(ctx, { x, y: TRAIN_Y - WHEEL_GAUGE_RADIUS, rx: radius, ry: radius }, rubber)
    fillArtEllipse(ctx, { x, y: TRAIN_Y + WHEEL_GAUGE_RADIUS, rx: radius, ry: radius }, rubber)
  }
  trainBody(ctx, ENGINE, color, night)
  const boilerPaint = reliefFill(ctx, BOILER, { albedo: color, finish: 'skin' }, night)
  raisedCutout(ctx, LIFT.boiler, night, () => fillArtEllipse(ctx, BOILER, boilerPaint))
  trainBody(ctx, CAB, '#604738', night)
  const funnelPaint = reliefFill(ctx, FUNNEL, { albedo: '#493b3b', finish: 'stone' }, night)
  raisedCutout(ctx, LIFT.funnel, night, () => fillArtEllipse(ctx, FUNNEL, funnelPaint))
  fillArtEllipse(ctx, { ...FUNNEL, rx: FUNNEL.mouth, ry: FUNNEL.mouth }, flatArtColor('#252c36', night))
  drawEngineLamp(ctx, night)
  ctx.globalAlpha = SMOKE_OPACITY
  for (const cloud of SMOKE) {
    fillArtEllipse(ctx, cloud, reliefFill(ctx, cloud, { albedo: '#fff0cf', finish: 'cloth' }, night))
    ctx.globalAlpha *= SMOKE_OPACITY
  }
  ctx.globalAlpha = 1
}

const CARRIAGE = { y: 27, h: 12, coupling: 3, axles: 3, axleRadius: 2.7, windowPitch: 4.5, windowInset: 2, windowDepth: 2, pin: 1 }

function drawCar(ctx: CanvasRenderingContext2D, car: Car, night: boolean): void {
  const { x, w, color, kind } = car
  const { y, h, coupling, axles, axleRadius, windowPitch, windowInset, windowDepth, pin } = CARRIAGE
  const chassis = flatArtColor('#4b3a2e', night)
  ctx.fillStyle = chassis
  ctx.fillRect(x + w, TRAIN_Y - pin, coupling, pin + pin)
  for (const axle of [x + axles, x + w - axles]) {
    fillArtEllipse(ctx, { x: axle, y: y + 1, rx: axleRadius, ry: axleRadius }, chassis)
    fillArtEllipse(ctx, { x: axle, y: y + h - 1, rx: axleRadius, ry: axleRadius }, chassis)
  }
  trainBody(ctx, { x, y, w, h }, color, night)
  if (kind === 'passenger') {
    ctx.fillStyle = night ? '#fdb976' : '#ead598'
    for (let left = x + coupling; left + coupling <= x + w; left += windowPitch) {
      ctx.fillRect(left, y + windowInset, coupling, windowDepth)
      ctx.fillRect(left, y + h - windowInset - windowDepth, coupling, windowDepth)
    }
  } else {
    drawFreight(ctx, car, night)
  }
}

const FREIGHT = { coal: '#504039', crate: '#cea36c', y: 29, h: 8, rim: 2.1, grain: .8, pitch: 4.1 }

function drawFreight(ctx: CanvasRenderingContext2D, car: Car, night: boolean): void {
  const { x, w, kind } = car
  const { y, h, rim, grain, pitch } = FREIGHT
  const coal = kind === 'coal'
  ctx.fillStyle = flatArtColor(coal ? FREIGHT.coal : FREIGHT.crate, night)
  ctx.fillRect(x + rim, y, w - rim - rim, h)
  for (let left = x + rim + rim; left < x + w - rim; left += pitch) {
    const seam = flatArtColor(coal ? '#76655b' : '#8b6444', night)
    if (coal) fillArtEllipse(ctx, { x: left, y: TRAIN_Y, rx: 1.6, ry: 2.3 }, seam)
    else {
      ctx.fillStyle = seam
      ctx.fillRect(left, y, grain, h)
    }
  }
}

const SIGNAL = { y: 14, disk: 3.3, lens: 1.55, arm: 7, stroke: 2, rise: 3 }

function drawSignal(ctx: CanvasRenderingContext2D, x: number, night: boolean): void {
  const { y, disk, lens, arm, stroke, rise } = SIGNAL
  const inward = -Math.sign(x)
  ctx.strokeStyle = flatArtColor('#e4bd85', night)
  ctx.lineWidth = stroke
  ctx.beginPath()
  ctx.moveTo(x, y)
  ctx.lineTo(x + arm * inward, y - rise)
  ctx.stroke()
  fillArtEllipse(ctx, { x, y, rx: disk, ry: disk }, flatArtColor('#4b3233', night))
  fillArtEllipse(ctx, { x, y, rx: lens, ry: lens }, night ? '#ff855b' : '#bb5b47')
}

export function drawStation(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const station = CONFIGURATIONS[variant] ?? CONFIGURATIONS[0]
  ctx.save()
  drawPlatform(ctx, night)
  drawDepot(ctx, station, night)
  drawRails(ctx, night)
  for (const car of station.cars) drawCar(ctx, car, night)
  drawEngine(ctx, station.train, night)
  drawSignal(ctx, station.signalX, night)
  ctx.restore()
}


export function drawPlatformBase(ctx: CanvasRenderingContext2D, night: boolean): void {
  drawPlatform(ctx, night)
  drawRails(ctx, night)
}

export function drawStationHouse(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  drawDepot(ctx, CONFIGURATIONS[variant] ?? CONFIGURATIONS[0], night)
}
