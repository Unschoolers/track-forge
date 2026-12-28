import { createGroundTileRandom } from './groundTexture'
import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from './zoneArtMaterials'

interface Point {
  readonly x: number
  readonly y: number
}

interface Box extends Point {
  readonly width: number
  readonly height: number
}

interface Building extends Box {
  readonly roof: RoofKind
  readonly roofColor: string
  readonly wall: string
  readonly trim: string
  readonly bays: number
  readonly awning?: string
}

interface Garden extends Point {
  readonly radius: number
  readonly blooms: string
}

interface Lot {
  readonly buildings: readonly Building[]
  readonly gardens: readonly Garden[]
  readonly court?: Box
  readonly turret?: Point
}

type RoofKind = 'shop' | 'stepped' | 'hip' | 'mansard' | 'terrace' | 'tile' | 'flat'

const LOTS: readonly [Lot, ...Lot[]] = [
  {
    buildings: [
      { x: -36, y: 4, width: 71, height: 20, roof: 'shop', roofColor: '#667c78', wall: '#d8ad81', trim: '#ffe2b1', bays: 4, awning: '#a94d3d' },
    ],
    gardens: [{ x: -35, y: 29, radius: 7, blooms: '#f2be60' }, { x: 36, y: 29, radius: 6, blooms: '#f0b0a8' }],
  },
  {
    buildings: [
      { x: -33, y: 5, width: 33, height: 21, roof: 'stepped', roofColor: '#785153', wall: '#bb6d55', trim: '#fbe2ac', bays: 2 },
      { x: 0, y: 0, width: 34, height: 24, roof: 'stepped', roofColor: '#5b7386', wall: '#d7ad72', trim: '#fbe6b9', bays: 2 },
    ],
    gardens: [{ x: -35, y: 30, radius: 7, blooms: '#f4c497' }, { x: 35, y: 27, radius: 8, blooms: '#ed828e' }],
  },
  {
    buildings: [
      { x: -34, y: 2, width: 58, height: 22, roof: 'hip', roofColor: '#69846f', wall: '#ddc48b', trim: '#fbebc2', bays: 3 },
    ],
    gardens: [{ x: -35, y: 28, radius: 6, blooms: '#e9a285' }, { x: 36, y: 30, radius: 6, blooms: '#ffce77' }],
    turret: { x: 24, y: 19 },
  },
  {
    buildings: [
      { x: -37, y: 10, width: 74, height: 16, roof: 'mansard', roofColor: '#5e718a', wall: '#a9828e', trim: '#f3d5c0', bays: 4 },
    ],
    gardens: [{ x: -38, y: 30, radius: 6, blooms: '#ffc6ac' }, { x: 36, y: 30, radius: 7, blooms: '#fcc774' }],
  },
  {
    court: { x: -36, y: 2, width: 73, height: 28 },
    buildings: [
      { x: -31, y: -8, width: 64, height: 15, roof: 'tile', roofColor: '#ad6248', wall: '#e5c69a', trim: '#fff0bb', bays: 4 },
      { x: -36, y: 9, width: 23, height: 16, roof: 'hip', roofColor: '#95644e', wall: '#d3a67b', trim: '#fae2b0', bays: 1 },
    ],
    gardens: [{ x: 14, y: 12, radius: 17, blooms: '#ffc074' }, { x: 34, y: 24, radius: 7, blooms: '#f7a1aa' }],
  },
  {
    buildings: [
      { x: -26, y: 3, width: 53, height: 23, roof: 'terrace', roofColor: '#84918a', wall: '#f0dec8', trim: '#fff5d9', bays: 3 },
    ],
    gardens: [{ x: -33, y: 17, radius: 9, blooms: '#e694ab' }, { x: 33, y: 19, radius: 8, blooms: '#f7bd79' }],
  },
  {
    buildings: [
      { x: -37, y: 7, width: 46, height: 18, roof: 'tile', roofColor: '#bc6144', wall: '#ebc18b', trim: '#fff0b9', bays: 2 },
      { x: 9, y: -1, width: 27, height: 23, roof: 'hip', roofColor: '#984c43', wall: '#e1a77a', trim: '#ffe4b2', bays: 2 },
    ],
    gardens: [{ x: -35, y: 28, radius: 6, blooms: '#f0c16e' }, { x: 33, y: 26, radius: 8, blooms: '#f7cba8' }],
  },
  {
    court: { x: -36, y: 3, width: 74, height: 27 },
    buildings: [
      { x: -35, y: -3, width: 71, height: 18, roof: 'flat', roofColor: '#5f7e84', wall: '#a5b1a5', trim: '#e4e2b5', bays: 4 },
      { x: -35, y: 12, width: 30, height: 16, roof: 'terrace', roofColor: '#65888a', wall: '#c4997e', trim: '#f4d0a1', bays: 2 },
    ],
    gardens: [{ x: 14, y: 25, radius: 7, blooms: '#e8a288' }, { x: 35, y: 24, radius: 8, blooms: '#fccb80' }],
  },
]

// Roof points are normalized to eave width and roof rise. The last edge is the front eave.
const ROOFS: Record<RoofKind, { readonly rise: number; readonly outline: readonly Point[]; readonly ridge: readonly Point[] }> = {
  shop: {
    rise: 20,
    outline: [{ x: 0, y: 0 }, { x: .09, y: -1 }, { x: .91, y: -1 }, { x: 1, y: 0 }],
    ridge: [{ x: 0, y: -.13 }, { x: .1, y: -.64 }, { x: .9, y: -.64 }, { x: 1, y: -.13 }],
  },
  stepped: {
    rise: 28,
    outline: [
      { x: 0, y: 0 }, { x: 0, y: -.32 }, { x: .12, y: -.32 }, { x: .12, y: -.54 },
      { x: .25, y: -.54 }, { x: .25, y: -.75 }, { x: .38, y: -.75 }, { x: .38, y: -1 },
      { x: .62, y: -1 }, { x: .62, y: -.75 }, { x: .75, y: -.75 }, { x: .75, y: -.54 },
      { x: .88, y: -.54 }, { x: .88, y: -.32 }, { x: 1, y: -.32 }, { x: 1, y: 0 },
    ],
    ridge: [{ x: .07, y: -.17 }, { x: .5, y: -.83 }, { x: .93, y: -.17 }],
  },
  hip: {
    rise: 28,
    outline: [{ x: 0, y: 0 }, { x: .15, y: -.91 }, { x: .85, y: -1 }, { x: 1, y: 0 }],
    ridge: [{ x: 0, y: 0 }, { x: .41, y: -.64 }, { x: .69, y: -.68 }, { x: 1, y: 0 }],
  },
  mansard: {
    rise: 33,
    outline: [{ x: 0, y: 0 }, { x: .11, y: -.68 }, { x: .26, y: -1 }, { x: .8, y: -1 }, { x: .94, y: -.68 }, { x: 1, y: 0 }],
    ridge: [{ x: .11, y: -.68 }, { x: .94, y: -.68 }],
  },
  terrace: {
    rise: 22,
    outline: [{ x: 0, y: 0 }, { x: .04, y: -1 }, { x: .97, y: -1 }, { x: 1, y: 0 }],
    ridge: [{ x: .1, y: -.21 }, { x: .13, y: -.79 }, { x: .9, y: -.79 }, { x: .91, y: -.21 }, { x: .1, y: -.21 }],
  },
  tile: {
    rise: 22,
    outline: [{ x: 0, y: 0 }, { x: .16, y: -1 }, { x: .89, y: -.91 }, { x: 1, y: 0 }],
    ridge: [{ x: 0, y: 0 }, { x: .29, y: -.61 }, { x: .94, y: -.52 }],
  },
  flat: {
    rise: 27,
    outline: [{ x: 0, y: 0 }, { x: 0, y: -.69 }, { x: .26, y: -.69 }, { x: .26, y: -1 }, { x: 1, y: -1 }, { x: 1, y: 0 }],
    ridge: [{ x: .07, y: -.16 }, { x: .07, y: -.53 }, { x: .33, y: -.53 }, { x: .33, y: -.83 }, { x: .93, y: -.83 }, { x: .93, y: -.16 }, { x: .07, y: -.16 }],
  },
}

const HALF = .5
const PAVERS = { bevel: 3, joint: 8, curb: 1.2 }
const DETAILS = {
  roof: { shingle: 3, edge: 1.6, shade: '#1c2234', chimneyWidth: 4, chimneyHeight: 6, chimneyOffset: .74 },
  wall: { plinth: 3, cornice: 1.5, course: 4, margin: 2 },
  window: { width: 6, height: 7, frame: 1, crossbar: .65, sill: 1.15 },
  door: { width: 6, height: 9, stepWidth: 11, stepHeight: 2.2, knob: .8 },
  shop: { depth: 5, stripe: 4, fascia: 1.5, end: 3 },
  dormer: { width: 6, height: 8, rise: .43, positions: [{ x: .23 }, { x: .51 }, { x: .79 }] },
  garden: { shadow: .4, flower: .8, canopyX: .93, canopyY: .79, trunk: 2, trunkLength: 5 },
  turret: { rx: 12, ry: 6, wallHeight: 18, rise: 20, notch: 8, paneHeight: 8, paneWidth: 4 },
}

function rectangle(ctx: CanvasRenderingContext2D, { x, y, width, height }: Box, color: string): void {
  ctx.fillStyle = color
  ctx.fillRect(x, y, width, height)
}

function path(ctx: CanvasRenderingContext2D, points: readonly Point[]): void {
  ctx.beginPath()
  for (const [index, point] of points.entries()) {
    if (index === 0) ctx.moveTo(point.x, point.y)
    else ctx.lineTo(point.x, point.y)
  }
}

function fillPath(ctx: CanvasRenderingContext2D, points: readonly Point[], color: string | CanvasGradient): void {
  path(ctx, points)
  ctx.closePath()
  ctx.fillStyle = color
  ctx.fill()
}

function strokePath(ctx: CanvasRenderingContext2D, points: readonly Point[], color: string, width: number): void {
  path(ctx, points)
  ctx.strokeStyle = color
  ctx.lineWidth = width
  ctx.stroke()
}

function drawPaving(ctx: CanvasRenderingContext2D, court: Box, night: boolean): void {
  const { x, y, width, height } = court
  const bevel = PAVERS.bevel
  const end = x + width
  const curb = y + height
  fillPath(ctx, [
    { x, y: y + bevel }, { x: x + bevel, y }, { x: end - bevel, y }, { x: end, y: y + bevel },
    { x: end - bevel, y: curb }, { x: x + bevel, y: curb },
  ], flatArtColor('#aaa898', night))
  const mortar = flatArtColor('#7f7c71', night)
  for (let joint = x + PAVERS.joint; joint < end - bevel; joint += PAVERS.joint) {
    rectangle(ctx, { x: joint, y, width: PAVERS.curb, height }, mortar)
  }
  rectangle(ctx, { x: x + bevel, y: curb, width: width - bevel - bevel, height: PAVERS.curb }, flatArtColor('#d5ceb4', night))
}

function drawPane(ctx: CanvasRenderingContext2D, box: Box, night: boolean): void {
  const { x, y, width, height } = box
  const { frame, crossbar, sill } = DETAILS.window
  rectangle(ctx, box, night ? '#ffd47e' : '#47636c')
  rectangle(ctx, { x, y, width: frame, height }, night ? '#ad704f' : '#6b8588')
  rectangle(ctx, { x, y: y + height * HALF, width, height: crossbar }, night ? '#795448' : '#aeb9ad')
  rectangle(ctx, { x: x + width * HALF, y, width: crossbar, height }, night ? '#795448' : '#aeb9ad')
  rectangle(ctx, { x: x - frame, y: y + height, width: width + frame + frame, height: sill }, flatArtColor('#ebcfaf', night))
}

function drawDoor(ctx: CanvasRenderingContext2D, x: number, base: number, night: boolean): void {
  const { width, height, stepWidth, stepHeight, knob } = DETAILS.door
  rectangle(ctx, { x: x - stepWidth * HALF, y: base, width: stepWidth, height: stepHeight }, flatArtColor('#918273', night))
  rectangle(ctx, { x: x - width * HALF, y: base - height, width, height }, flatArtColor('#5f4a45', night))
  rectangle(ctx, { x: x + knob, y: base - height * HALF, width: knob, height: knob }, night ? '#e9ad65' : '#e9ce91')
}

function drawFacade(ctx: CanvasRenderingContext2D, building: Building, night: boolean): void {
  const { x, y, width, height, wall, trim, bays } = building
  const { course, cornice, margin, plinth } = DETAILS.wall
  const end = y + height
  const face = ctx.createLinearGradient(x, y, x, end)
  face.addColorStop(0, flatArtColor('#493f3a', night))
  face.addColorStop(HALF, flatArtColor(wall, night))
  face.addColorStop(1, flatArtColor('#756255', night))
  ctx.fillStyle = face
  ctx.fillRect(x, y, width, height)
  const mortar = night ? 'rgba(23, 30, 48, .18)' : 'rgba(76, 52, 42, .18)'
  for (let row = y + course; row < end - course; row += course) {
    rectangle(ctx, { x, y: row, width, height: 1 }, mortar)
  }
  const trimColor = flatArtColor(trim, night)
  rectangle(ctx, { x, y, width, height: cornice }, trimColor)
  rectangle(ctx, { x, y: end - plinth, width, height: plinth }, mortar)
  rectangle(ctx, { x, y, width: margin, height: height - plinth }, trimColor)
  rectangle(ctx, { x: x + width - margin, y, width: margin, height: height - plinth }, trimColor)
  const bayWidth = width / bays
  const windowWidth = building.awning ? bayWidth - margin - margin : DETAILS.window.width
  for (let bay = 0; bay < bays; bay += 1) {
    const center = x + bayWidth * (bay + HALF)
    if (bay === Math.floor(bays * HALF)) drawDoor(ctx, center, end, night)
    else drawPane(ctx, { x: center - windowWidth * HALF, y: y + plinth + cornice, width: windowWidth, height: DETAILS.window.height }, night)
  }
}

function drawRoof(ctx: CanvasRenderingContext2D, building: Building, night: boolean): void {
  const { x, y, width, roof, roofColor, trim } = building
  const { rise, outline, ridge } = ROOFS[roof]
  const { shingle, edge, shade } = DETAILS.roof
  const project = (point: Point): Point => ({ x: x + point.x * width, y: y + point.y * rise })
  const shape = outline.map(project)
  const litRoof = reliefFill(ctx, { x: x + width * HALF, y: y - rise * HALF, rx: width * HALF, ry: rise * HALF }, { albedo: roofColor, finish: 'stone' }, night)
  fillPath(ctx, shape, litRoof)
  ctx.save()
  path(ctx, shape)
  ctx.closePath()
  ctx.clip()
  const seams = night ? 'rgba(19, 28, 44, .21)' : 'rgba(39, 41, 57, .20)'
  for (let row = y - rise + shingle; row < y; row += shingle) {
    rectangle(ctx, { x, y: row, width, height: 1 }, seams)
  }
  strokePath(ctx, ridge.map(project), flatArtColor(roof === 'terrace' || roof === 'flat' ? trim : shade, night), edge)
  ctx.restore()
  strokePath(ctx, [{ x, y }, { x: x + width, y }], flatArtColor(trim, night), edge)
}

function drawRoofFixtures(ctx: CanvasRenderingContext2D, building: Building, night: boolean): void {
  const { roof, x, y, width, trim } = building
  if (roof === 'mansard') {
    const { width: paneWidth, height, rise } = DETAILS.dormer
    const roofHeight = ROOFS.mansard.rise
    for (const position of DETAILS.dormer.positions) {
      const bx = x + width * position.x
      const by = y - roofHeight * rise
      fillPath(ctx, [{ x: bx - paneWidth, y: by }, { x: bx, y: by - paneWidth }, { x: bx + paneWidth, y: by }], flatArtColor(trim, night))
      drawPane(ctx, { x: bx - paneWidth * HALF, y: by, width: paneWidth, height }, night)
    }
    return
  }
  if (roof === 'flat' || roof === 'stepped') return
  const { chimneyWidth, chimneyHeight, chimneyOffset, edge } = DETAILS.roof
  const chimney = { x: x + width * chimneyOffset, y: y - ROOFS[roof].rise * HALF, width: chimneyWidth, height: chimneyHeight }
  rectangle(ctx, chimney, flatArtColor('#a57966', night))
  rectangle(ctx, { ...chimney, width: chimneyWidth + edge, height: edge }, flatArtColor(trim, night))
}

function drawAwning(ctx: CanvasRenderingContext2D, building: Building, night: boolean): void {
  if (!building.awning) return
  const { x, y, width } = building
  const { depth, stripe, end, fascia } = DETAILS.shop
  const cover = { x: x + end, y: y + fascia, width: width - end - end, height: depth }
  rectangle(ctx, cover, flatArtColor(building.awning, night))
  const stripeColor = flatArtColor('#f6d5ab', night)
  for (let offset = stripe; offset < cover.width - stripe; offset += stripe + stripe) {
    rectangle(ctx, { ...cover, x: cover.x + offset, width: stripe }, stripeColor)
  }
  rectangle(ctx, { ...cover, y: cover.y + depth, height: fascia }, flatArtColor('#684a49', night))
}

function drawTurret(ctx: CanvasRenderingContext2D, base: Point, night: boolean): void {
  const { rx, ry, wallHeight, rise, notch, paneHeight, paneWidth } = DETAILS.turret
  const eave = base.y - wallHeight
  const wall = { x: base.x, y: base.y, rx, ry }
  const wallColor = reliefFill(ctx, wall, { albedo: '#c7ab82', finish: 'stone' }, night)
  rectangle(ctx, { x: base.x - rx, y: eave, width: rx + rx, height: wallHeight }, flatArtColor('#c7ab82', night))
  fillArtEllipse(ctx, wall, wallColor)
  fillArtEllipse(ctx, { ...wall, y: eave }, flatArtColor('#416961', night))
  const cap = { ...wall, y: eave - rise * HALF, ry: rise * HALF }
  fillPath(ctx, [
    { x: base.x - rx, y: eave }, { x: base.x - notch, y: eave - rise * HALF },
    { x: base.x, y: eave - rise }, { x: base.x + notch, y: eave - rise * HALF }, { x: base.x + rx, y: eave },
    { x: base.x, y: eave + ry },
  ], reliefFill(ctx, cap, { albedo: '#608f88', finish: 'stone' }, night))
  drawPane(ctx, { x: base.x - paneWidth * HALF, y: base.y - paneHeight, width: paneWidth, height: paneHeight }, night)
}

function drawGarden(ctx: CanvasRenderingContext2D, garden: Garden, night: boolean): void {
  const { x, y, radius, blooms } = garden
  const { canopyX, canopyY, shadow, flower, trunk, trunkLength } = DETAILS.garden
  const crown = { x, y, rx: radius * canopyX, ry: radius * canopyY }
  softArtShadow(ctx, { ...crown, x: x + trunk, y: y + trunkLength }, night, shadow)
  rectangle(ctx, { x: x - trunk * HALF, y, width: trunk, height: radius + trunkLength }, flatArtColor('#765847', night))
  fillArtEllipse(ctx, crown, reliefFill(ctx, crown, { albedo: '#527747', finish: 'leaf' }, night))
  const petals = flatArtColor(blooms, night)
  const clusters = [{ x: -.56, y: .14, scale: .32 }, { x: -.36, y: -.39, scale: .33 }, { x: .17, y: -.43, scale: .33 }, { x: .45, y: -.03, scale: .36 }, { x: .15, y: .38, scale: .33 }]
  for (const cluster of clusters) {
    const leaf = { x: x + cluster.x * radius, y: y + cluster.y * radius, rx: cluster.scale * radius, ry: cluster.scale * radius }
    fillArtEllipse(ctx, leaf, reliefFill(ctx, leaf, { albedo: '#72884c', finish: 'leaf' }, night))
    fillArtEllipse(ctx, { ...leaf, rx: flower, ry: flower }, petals)
  }
}

const BORDER = { first: -41, last: 41, y: -32, jitter: 5, pitch: 6, min: 4, range: 4, slope: .8, salt: 0x9e83 }
const LEAVES = ['#48643b', '#5f793d', '#415c42', '#70864b'] as const

function hedge(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const { first, last, y, jitter, pitch, min, range, slope, salt } = BORDER
  const random = createGroundTileRandom(variant, salt)
  for (let x = first; x < last; x += pitch) {
    const rx = min + random() * range
    const leaf = { x, y: y + (random() - HALF) * jitter, rx, ry: rx * slope }
    const albedo = LEAVES[Math.floor(random() * LEAVES.length)] ?? LEAVES[0]
    fillArtEllipse(ctx, leaf, reliefFill(ctx, leaf, { albedo, finish: 'leaf' }, night))
  }
}

export function drawFrontage(ctx: CanvasRenderingContext2D, variant: number, night: boolean): void {
  const lot = LOTS[variant % LOTS.length] ?? LOTS[0]
  const shadow = { x: 3, y: 13, rx: 43, ry: 20, alpha: .75, width: 1.15, depth: 1.14 }
  ctx.save()
  hedge(ctx, variant, night)
  ctx.scale(shadow.width, shadow.depth)
  softArtShadow(ctx, shadow, night, shadow.alpha)
  if (lot.court) drawPaving(ctx, lot.court, night)
  for (const building of lot.buildings) {
    drawFacade(ctx, building, night)
    drawRoof(ctx, building, night)
    drawRoofFixtures(ctx, building, night)
    drawAwning(ctx, building, night)
  }
  if (lot.turret) drawTurret(ctx, lot.turret, night)
  for (const garden of lot.gardens) drawGarden(ctx, garden, night)
  ctx.restore()
}
