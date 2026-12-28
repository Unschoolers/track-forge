import { drawCityContainer, drawCityPlanter } from './zoneArtCity'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

type SkylineFeature = 'downtown-block' | 'freight-block'
type SkylinePainter = (ctx: CanvasRenderingContext2D, night: boolean) => void

interface Plan {
  readonly x: number
  readonly y: number
  readonly w: number
  readonly h: number
}

interface Building extends Plan {
  readonly rise: number
  readonly roof: string
  readonly face: string
}

const HALF = .5
const TOPIARY = { x: 39, y: 33, scale: .18 }
const HIGH_RISE = { stretch: 1.19, lobby: 33 }
const EAVE = { top: 1.25, corner: 2.7, exposure: .18 }
const FRONT = { shade: .16, middle: .54 }
const SHADOW = { x: 3, y: 4, spread: 5, cast: .12, alpha: .68 }
const WINDOW = { border: 3, margin: 1.5, width: .68, height: .61, pattern: 7, shift: 3, lit: 4, bright: 2 }
const COLORS = {
  edge: '#d1cbbb', masonry: '#94816e', asphalt: '#555c62', trim: '#28373e',
  darkGlass: '#33535e', skyGlass: '#749aa3', unlit: '#26394a',
  incandescent: '#ffe0a0', dimmed: '#ae824f', metal: '#aeb6af',
  shadow: 'rgba(5, 13, 21, .27)', sheen: 'rgba(220, 238, 237, .23)',
}

function rect(ctx: CanvasRenderingContext2D, { x, y, w, h }: Plan, color: string | CanvasGradient): void {
  ctx.fillStyle = color
  ctx.fillRect(x, y, w, h)
}

function roof(ctx: CanvasRenderingContext2D, plan: Plan, albedo: string, night: boolean): void {
  const { x, y, w, h } = plan
  const gradient = reliefFill(ctx, { x: x + w * HALF, y: y + h * HALF, rx: w * HALF, ry: h * HALF }, { albedo, finish: 'stone' }, night)
  rect(ctx, plan, gradient)
  rect(ctx, { x, y: y + h - EAVE.top, w, h: EAVE.top }, COLORS.shadow)
  rect(ctx, { x, y, w: EAVE.top, h }, COLORS.sheen)
}

function shadow(ctx: CanvasRenderingContext2D, building: Building, night: boolean): void {
  const { x, y, w, h, rise } = building
  const step = rise * SHADOW.cast
  softArtShadow(ctx, {
    x: x + w * HALF + SHADOW.x + step,
    y: y + h * HALF + rise + SHADOW.y,
    rx: w * HALF + SHADOW.spread + step,
    ry: h * HALF + SHADOW.spread,
  }, night, SHADOW.alpha)
}

function facade(ctx: CanvasRenderingContext2D, body: Building, night: boolean): void {
  const { x, y, w, h, rise, face } = body
  const top = y + h - EAVE.top
  const paint = ctx.createLinearGradient(x, top, x + w * FRONT.shade, top + rise)
  paint.addColorStop(0, flatArtColor(face, night))
  paint.addColorStop(FRONT.middle, flatArtColor(face, night))
  paint.addColorStop(1, flatArtColor(COLORS.trim, night))
  rect(ctx, { x, y: top, w, h: rise + EAVE.top }, paint)
  rect(ctx, { x: x + w - EAVE.corner, y: top, w: EAVE.corner, h: rise + EAVE.top }, COLORS.shadow)
}

function building(ctx: CanvasRenderingContext2D, body: Building, night: boolean): void {
  const { x, y, w } = body
  facade(ctx, body, night)
  roof(ctx, body, body.roof, night)
  rect(ctx, { x, y, w, h: EAVE.top }, flatArtColor(COLORS.edge, night))
}

interface Storeys {
  readonly rows: number
  readonly columns: number
}

function windowColor(seed: number, night: boolean): string {
  if (!night) return seed < WINDOW.lit ? COLORS.skyGlass : COLORS.darkGlass
  if (seed < WINDOW.bright) return COLORS.incandescent
  return seed < WINDOW.lit ? COLORS.dimmed : COLORS.unlit
}

function windows(ctx: CanvasRenderingContext2D, body: Building, { rows, columns }: Storeys, night: boolean): void {
  const span = (body.w - WINDOW.border - WINDOW.border) / columns
  const floor = (body.rise - WINDOW.margin - WINDOW.margin) / rows
  const top = body.y + body.h + WINDOW.margin
  const left = body.x + WINDOW.border
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const seed = (row * WINDOW.shift + column + Math.floor(column * HALF)) % WINDOW.pattern
      rect(ctx, {
        x: left + column * span,
        y: top + row * floor,
        w: span * WINDOW.width,
        h: floor * WINDOW.height,
      }, windowColor(seed, night))
    }
  }
}

const ART_DECO = {
  podium: { x: -33, y: -13, w: 63, h: 33, rise: 14, roof: '#bcb19b', face: '#ac9077' },
  tower: { x: -24, y: -28, w: 44, h: 27, rise: 19, roof: '#cabc9e', face: '#af886a' },
  crown: { x: -14, y: -37, w: 24, h: 13, rise: 23, roof: '#d7bd89', face: '#ac815d' },
  finial: { x: -5, y: -46, w: 5, h: 14, rise: 3, roof: '#d3d5c5', face: '#8e7955' },
  podiumWindows: { rows: 2, columns: 10 },
  towerWindows: { rows: 5, columns: 8 },
  crownWindows: { rows: 5, columns: 4 },
}

function drawArtDeco(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { podium, tower, crown, finial, podiumWindows, towerWindows, crownWindows } = ART_DECO
  shadow(ctx, podium, night)
  building(ctx, podium, night)
  windows(ctx, podium, podiumWindows, night)
  building(ctx, tower, night)
  windows(ctx, tower, towerWindows, night)
  building(ctx, crown, night)
  windows(ctx, crown, crownWindows, night)
  building(ctx, finial, night)
}

const GLASS_TOWER = {
  podium: { x: -36, y: 11, w: 66, h: 16, rise: 8, roof: '#778b8c', face: '#5c7578' },
  podiumWindows: { rows: 1, columns: 8 },
  roof: { x: -31, y: -42, w: 55, h: 25 },
  core: { x: -13, y: -37, w: 15, h: 9 },
  corner: 13, rise: 44, center: .63, glaze: .38, floors: 9, columns: 8,
  bright: '#a1c5c9', mid: '#5d8a9c', dark: '#324b65',
}

function curvedGlazing(ctx: CanvasRenderingContext2D, wall: Building, night: boolean): void {
  const { x, y, w, h, rise } = wall
  const { corner, center, glaze, bright, mid, dark } = GLASS_TOWER
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(x, y, w, h + rise, corner)
  ctx.clip()
  const paint = ctx.createLinearGradient(x, y, x + w, y)
  paint.addColorStop(0, flatArtColor(dark, night))
  paint.addColorStop(glaze, flatArtColor(bright, night))
  paint.addColorStop(center, flatArtColor(mid, night))
  paint.addColorStop(1, flatArtColor(dark, night))
  rect(ctx, { x, y, w, h: h + rise }, paint)
  const sky = ctx.createLinearGradient(x, y, x + w, y + h)
  sky.addColorStop(0, 'rgba(202,247,255,0)')
  sky.addColorStop(glaze, 'rgba(202,247,255,.35)')
  sky.addColorStop(HALF, 'rgba(202,247,255,.04)')
  sky.addColorStop(center, 'rgba(32,48,83,.38)')
  sky.addColorStop(1, 'rgba(32,48,83,.08)')
  rect(ctx, { x, y, w, h: h + rise }, sky)
  ctx.globalAlpha *= EAVE.exposure + HALF
  windows(ctx, wall, { rows: GLASS_TOWER.floors, columns: GLASS_TOWER.columns }, night)
  ctx.restore()
}

function drawGlassTower(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { podium, podiumWindows, roof: cap, core, corner, rise, bright, dark } = GLASS_TOWER
  shadow(ctx, podium, night)
  building(ctx, podium, night)
  windows(ctx, podium, podiumWindows, night)
  curvedGlazing(ctx, { ...cap, rise, roof: bright, face: dark }, night)
  ctx.save()
  ctx.beginPath()
  ctx.roundRect(cap.x, cap.y, cap.w, cap.h, corner)
  ctx.clip()
  roof(ctx, cap, bright, night)
  rect(ctx, { ...cap, h: EAVE.top }, COLORS.sheen)
  roof(ctx, core, dark, night)
  ctx.restore()
}

const HELIPAD = {
  podium: { x: -37, y: -2, w: 66, h: 29, rise: 9, roof: '#a2947e', face: '#8d7268' },
  tower: { x: -22, y: -42, w: 51, h: 23, rise: 43, roof: '#8f9182', face: '#65767d' },
  podiumWindows: { rows: 1, columns: 9 },
  towerWindows: { rows: 9, columns: 7 },
  ring: { x: 3, y: -30, rx: 13, ry: 8 },
  disk: { x: 3, y: -30, rx: 11, ry: 6.5 },
  glyph: { x: -2, y: -34, h: 8, w: 2.2, gap: 7, barY: -31, barW: 9 },
  plant: { x: -19, y: -37, w: 8, h: 11 },
}

function drawHelipad(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { podium, tower, podiumWindows, towerWindows, ring, disk, glyph, plant } = HELIPAD
  shadow(ctx, podium, night)
  building(ctx, podium, night)
  windows(ctx, podium, podiumWindows, night)
  building(ctx, tower, night)
  windows(ctx, tower, towerWindows, night)
  const marking = night ? COLORS.incandescent : '#f3e8bb'
  fillArtEllipse(ctx, ring, marking)
  fillArtEllipse(ctx, disk, flatArtColor(COLORS.asphalt, night))
  rect(ctx, glyph, marking)
  rect(ctx, { ...glyph, x: glyph.x + glyph.gap }, marking)
  rect(ctx, { x: glyph.x, y: glyph.barY, w: glyph.barW, h: glyph.w }, marking)
  roof(ctx, plant, COLORS.metal, night)
}

const COURTYARD = {
  paving: { x: -38, y: 12, w: 75, h: 24, rise: 2, roof: '#b4a78e', face: '#827367' },
  west: { x: -36, y: -38, w: 28, h: 23, rise: 45, roof: '#bf997c', face: '#946b62' },
  east: { x: 7, y: -25, w: 29, h: 21, rise: 33, roof: '#96a293', face: '#607b78' },
  westWindows: { rows: 8, columns: 4 },
  eastWindows: { rows: 6, columns: 4 },
  planter: { x: -1, y: 25, rx: 8, ry: 6 },
  fountain: { x: -1, y: 25, rx: 4.5, ry: 3 },
  run: { x: -34, y: 33, w: 66, h: 1 },
  vents: [{ x: -30, y: -33, w: 15, h: 5 }, { x: 13, y: -20, w: 16, h: 5 }],
}

function drawCourtyard(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { paving, west, east, westWindows, eastWindows, planter, fountain, run, vents } = COURTYARD
  shadow(ctx, paving, night)
  building(ctx, paving, night)
  rect(ctx, run, flatArtColor(COLORS.edge, night))
  building(ctx, west, night)
  windows(ctx, west, westWindows, night)
  building(ctx, east, night)
  windows(ctx, east, eastWindows, night)
  fillArtEllipse(ctx, planter, flatArtColor(COLORS.edge, night))
  fillArtEllipse(ctx, fountain, reliefFill(ctx, fountain, { albedo: '#487977', finish: 'stone' }, night))
  for (const vent of vents) roof(ctx, vent, COLORS.metal, night)
}

const DEPOT = {
  apron: { x: -38, y: 12, w: 70, h: 21, rise: 1, roof: '#868884', face: '#636d6a' },
  hall: { x: -37, y: -28, w: 70, h: 35, rise: 16, roof: '#99a2a5', face: '#927465' },
  cargo: { x: -17, y: 29, scaleX: .29, scaleY: .22, variant: 0 },
  bays: { count: 5, x: -33, y: 11, w: 9, h: 11, step: 13, sill: 2 },
  seams: { first: -31, last: 28, step: 5, y: -26, w: .9, h: 31 },
  lights: { offset: 1.5, edge: 2, width: 6, h: 1.6 },
}

function drawDepot(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { apron, hall, cargo, bays, seams, lights } = DEPOT
  shadow(ctx, apron, night)
  building(ctx, apron, night)
  building(ctx, hall, night)
  for (let x = seams.first; x < seams.last; x += seams.step) {
    rect(ctx, { ...seams, x }, COLORS.shadow)
  }
  for (let i = 0; i < bays.count; i++) {
    const x = bays.x + i * bays.step
    rect(ctx, { ...bays, x }, flatArtColor(COLORS.trim, night))
    rect(ctx, { x, y: bays.y + bays.h, w: bays.w, h: bays.sill }, flatArtColor(COLORS.masonry, night))
    rect(ctx, { x: x + lights.offset, y: bays.y - lights.edge, w: lights.width, h: lights.h }, night ? COLORS.incandescent : COLORS.edge)
  }
  ctx.save()
  ctx.translate(cargo.x, cargo.y)
  ctx.scale(cargo.scaleX, cargo.scaleY)
  drawCityContainer(ctx, cargo.variant, night)
  ctx.restore()
}

const FACTORY = {
  hall: { x: -39, y: -30, w: 71, h: 45, rise: 17, roof: '#9d9e88', face: '#925e4e' },
  windows: { rows: 2, columns: 9 },
  teeth: { count: 4, pitch: 11, flashing: 1.4, glass: 3.8, inset: 2 },
  annex: { x: 17, y: 11, w: 21, h: 15, rise: 8, roof: '#9ea6a2', face: '#6d7471' },
}

function sawtoothRoof(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { hall, teeth } = FACTORY
  const x = hall.x + teeth.inset
  const w = hall.w - teeth.inset - teeth.inset
  const h = teeth.pitch - teeth.glass
  const glazing = night ? '#c29664' : COLORS.darkGlass
  for (let i = 0; i < teeth.count; i++) {
    const y = hall.y + i * teeth.pitch
    roof(ctx, { x, y, w, h }, COLORS.metal, night)
    rect(ctx, { x, y: y + h, w, h: teeth.glass }, glazing)
    rect(ctx, { x, y, w, h: teeth.flashing }, COLORS.sheen)
  }
}

function drawFactory(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { hall, windows: openings, annex } = FACTORY
  shadow(ctx, hall, night)
  building(ctx, hall, night)
  sawtoothRoof(ctx, night)
  windows(ctx, hall, openings, night)
  building(ctx, annex, night)
}

interface Vessel {
  readonly x: number
  readonly y: number
  readonly rx: number
  readonly ry: number
  readonly rise: number
  readonly albedo: string
}

const VESSEL = { glint: .31, mid: .64, cap: .75, seam: 1.1, highlight: '#d2cbad' }

function paintVessel(ctx: CanvasRenderingContext2D, body: Vessel, night: boolean): void {
  const { x, y, rx, ry, rise, albedo } = body
  const paint = ctx.createLinearGradient(x - rx, y, x + rx, y)
  paint.addColorStop(0, flatArtColor(COLORS.trim, night))
  paint.addColorStop(VESSEL.glint, flatArtColor(albedo, night))
  paint.addColorStop(VESSEL.mid, flatArtColor(albedo, night))
  paint.addColorStop(1, flatArtColor(COLORS.asphalt, night))
  fillArtEllipse(ctx, { x, y: y + rise, rx, ry }, paint)
  rect(ctx, { x: x - rx, y, w: rx + rx, h: rise }, paint)
  fillArtEllipse(ctx, body, reliefFill(ctx, body, { albedo, finish: 'stone' }, night))
  for (const level of [VESSEL.glint, VESSEL.mid]) {
    const band = { x, y: y + rise * level, rx, ry }
    ctx.beginPath()
    ctx.ellipse(band.x, band.y, rx, ry, 0, 0, Math.PI)
    ctx.lineWidth = VESSEL.seam
    ctx.strokeStyle = COLORS.shadow
    ctx.stroke()
  }
  const cap = { x, y, rx: rx * VESSEL.cap, ry: ry * VESSEL.cap }
  fillArtEllipse(ctx, cap, reliefFill(ctx, cap, { albedo: VESSEL.highlight, finish: 'matte' }, night))
  const hatch = { x: x + rx * VESSEL.cap, y, rx: VESSEL.seam + VESSEL.seam, ry: VESSEL.seam }
  fillArtEllipse(ctx, hatch, flatArtColor(COLORS.trim, night))
}

const SILOS = {
  base: { x: -39, y: 11, w: 73, h: 20, rise: 4, roof: '#9a9381', face: '#6f7066' },
  bunker: { x: -36, y: -11, w: 21, h: 18, rise: 15, roof: '#a18e6f', face: '#806950' },
  openings: { rows: 2, columns: 3 },
  vessels: [
    { x: -15, y: -32, rx: 13, ry: 8, rise: 36, albedo: '#aab0a7' },
    { x: 10, y: -31, rx: 13, ry: 8, rise: 36, albedo: '#a7b6b5' },
    { x: -2, y: -13, rx: 14, ry: 8, rise: 36, albedo: '#a8b3a7' },
    { x: 22, y: -12, rx: 12, ry: 8, rise: 34, albedo: '#91a7a8' },
  ],
  transfer: { x: -30, y: -13, w: 49, h: 4 },
}

function drawSilos(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { base, bunker, openings, transfer, vessels } = SILOS
  shadow(ctx, base, night)
  building(ctx, base, night)
  building(ctx, bunker, night)
  windows(ctx, bunker, openings, night)
  for (const vessel of vessels) paintVessel(ctx, vessel, night)
  roof(ctx, transfer, '#807769', night)
}

const REFINERY = {
  building: { x: -37, y: -20, w: 53, h: 26, rise: 20, roof: '#8c8580', face: '#795e58' },
  openings: { rows: 3, columns: 6 },
  stack: { x: -23, y: -39, rx: 6, ry: 5, rise: 48, albedo: '#ab634e' },
  mouth: { x: -23, y: -39, rx: 3.8, ry: 2.6 },
  tank: { x: 17, y: 5, rx: 17, ry: 11, rise: 18, albedo: '#a3ada1' },
  sump: { x: -37, y: 14, w: 67, h: 21, rise: 2, roof: '#828475', face: '#626e6b' },
  pipes: [{ x: -16, y: 14, w: 29, h: 4 }, { x: -16, y: -2, w: 4, h: 20 }],
  stackBands: [{ x: -29, y: -30, w: 12, h: 4 }, { x: -29, y: -20, w: 12, h: 4 }],
}

function drawRefinery(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { building: hall, openings, stack, mouth, tank, sump, pipes, stackBands } = REFINERY
  shadow(ctx, sump, night)
  building(ctx, sump, night)
  building(ctx, hall, night)
  windows(ctx, hall, openings, night)
  paintVessel(ctx, stack, night)
  fillArtEllipse(ctx, mouth, flatArtColor(COLORS.trim, night))
  for (const band of stackBands) roof(ctx, band, '#d5bd9d', night)
  for (const pipe of pipes) roof(ctx, pipe, '#9c8768', night)
  paintVessel(ctx, tank, night)
}

function drawEntrance(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.translate(side * TOPIARY.x, TOPIARY.y)
    ctx.scale(TOPIARY.scale, TOPIARY.scale)
    drawCityPlanter(ctx, variant, night)
    ctx.restore()
  }
}

const SKYLINE: Record<SkylineFeature, readonly SkylinePainter[]> = {
  'downtown-block': [drawArtDeco, drawGlassTower, drawHelipad, drawCourtyard],
  'freight-block': [drawDepot, drawFactory, drawSilos, drawRefinery],
}

/** Stamps use road-local coordinates with the public facade on the positive Y side. */
export function drawSkyline(ctx: CanvasRenderingContext2D, feature: SkylineFeature, variant: number, night: boolean): void {
  const painters = SKYLINE[feature]
  const paint = painters[variant % painters.length]
  if (feature === 'downtown-block') {
    drawEntrance(ctx, variant, night)
    // Keep the lobby on the pavement as the upper floors climb past the podium.
    ctx.translate(0, HIGH_RISE.lobby * (1 - HIGH_RISE.stretch))
    ctx.scale(1, HIGH_RISE.stretch)
  }
  paint?.(ctx, night)
}
