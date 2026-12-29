import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const FLOOR = { width: 768, height: 512, pitch: 64, inset: 1.25, face: 61.5, bevel: 4 }
const TILE_BODY = { x: 32, y: 32, rx: 36, ry: 36 }
const TILE_DEPTH = .28
const TILE_SHOULDER = 'M 3 54 V 9 Q 3 3 9 3 H 54'
const TILE_RECESS = 'M 61 10 V 55 Q 61 61 55 61 H 10'
const TILE_GLAZE = 'M 8 12 Q 8 8 13 8 H 53 Q 44 11 28 13 L 12 19 Q 8 17 8 12 Z'
const TILE_FACE = ['#a3c9be', '#b9d8cd', '#aacfca', '#b0d2c6', '#93bfb6'] as const
const TILE_TRIM = { main: '#689fa2', alternate: '#79ada8', inlay: '#d1e7d5' }
const TRIM_DIAMOND = 'M 32 8 L 56 32 32 56 8 32 Z M 32 20 L 44 32 32 44 20 32 Z'
const TRIM_CORNERS = 'M 3 3 L 15 3 3 15 Z M 61 3 L 61 15 49 3 Z M 61 61 L 49 61 61 49 Z M 3 61 L 3 49 15 61 Z'
const TILE_LINES = { bevel: 1.1, trim: 1.8, trimColumn: 7, trimRow: 6, alternateRow: 2 }

function paintTileFace(ctx: CanvasRenderingContext2D, color: string, night: boolean): void {
  ctx.fillStyle = reliefFill(ctx, TILE_BODY, { albedo: color, finish: 'stone' }, night, TILE_DEPTH)
  ctx.beginPath()
  ctx.roundRect(FLOOR.inset, FLOOR.inset, FLOOR.face, FLOOR.face, FLOOR.bevel)
  ctx.fill()
  ctx.strokeStyle = night ? '#b5eee94a' : '#fbfff3b5'
  ctx.lineWidth = TILE_LINES.bevel
  ctx.stroke(new Path2D(TILE_SHOULDER))
  ctx.strokeStyle = '#233f4953'
  ctx.stroke(new Path2D(TILE_RECESS))
  ctx.fillStyle = night ? '#a2eef211' : '#f7fff22a'
  ctx.fill(new Path2D(TILE_GLAZE))
}

function paintTileTrim(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.strokeStyle = flatArtColor(TILE_TRIM.inlay, night)
  ctx.lineWidth = TILE_LINES.trim
  ctx.stroke(new Path2D(TRIM_DIAMOND))
  ctx.fillStyle = ctx.strokeStyle
  ctx.fill(new Path2D(TRIM_CORNERS))
}

function paintCeramic(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.fillStyle = night ? '#334c59' : '#809e93'
  ctx.fillRect(0, 0, FLOOR.width, FLOOR.height)
  for (let y = 0; y < FLOOR.height; y += FLOOR.pitch) {
    const row = y / FLOOR.pitch
    for (let x = 0; x < FLOOR.width; x += FLOOR.pitch) {
      const column = x / FLOOR.pitch
      const trim = column === TILE_LINES.trimColumn || row === TILE_LINES.trimRow
      const tile = TILE_FACE[(column * TILE_LINES.alternateRow + row) % TILE_FACE.length] ?? TILE_FACE[0]
      ctx.save()
      ctx.translate(x, y)
      const enamel = row === TILE_LINES.trimRow ? TILE_TRIM.main : TILE_TRIM.alternate
      paintTileFace(ctx, trim ? enamel : tile, night)
      if (trim) paintTileTrim(ctx, night)
      ctx.restore()
    }
  }
}

const WATER = {
  shape: 'M 288 287 C 324 246 356 268 387 258 C 419 247 440 220 476 230 C 512 240 516 259 560 255 C 598 251 621 275 607 302 C 599 320 567 318 544 333 C 519 350 487 343 468 360 C 436 389 414 380 386 394 C 349 413 315 395 326 369 C 335 348 310 350 296 345 C 270 336 268 310 288 287 Z',
  wetEdge: 'M 274 287 C 304 264 313 255 342 261 M 473 224 Q 510 233 523 245 M 618 273 Q 629 300 609 313 M 544 341 Q 522 353 506 352 M 387 405 Q 355 417 334 404',
  ripples: 'M 303 305 Q 314 287 345 284 M 324 328 Q 343 337 364 329 M 355 376 Q 380 370 395 362 M 511 273 Q 549 263 569 269 M 543 313 Q 568 303 586 305 M 456 346 Q 464 341 472 340',
  reflection: 'M 341 284 C 372 277 403 275 428 255 Q 461 230 485 245 C 463 245 449 271 422 276 Q 389 281 359 296 Q 336 306 320 303 Q 326 293 341 284 Z M 492 316 Q 508 305 538 306 Q 560 304 575 290 Q 565 309 540 312 Q 510 312 492 316 Z',
  focus: { x: 431, y: 302, radius: 180 },
  stops: { shoulder: .48, edge: .88 },
  width: { outline: 3.2, lip: 1, ripple: 1.65 },
}
const FOAM = [
  { x: 433, y: 266, r: 7.1 }, { x: 448, y: 258, r: 10.4 }, { x: 466, y: 256, r: 5.2 },
  { x: 479, y: 260, r: 11 }, { x: 496, y: 270, r: 6.2 }, { x: 508, y: 274, r: 4 },
  { x: 586, y: 280, r: 8.1 }, { x: 597, y: 289, r: 4.7 }, { x: 589, y: 298, r: 6.7 },
  { x: 292, y: 322, r: 8.3 }, { x: 306, y: 333, r: 6.2 }, { x: 320, y: 333, r: 10.8 },
  { x: 337, y: 340, r: 5.5 }, { x: 340, y: 372, r: 7.5 }, { x: 353, y: 385, r: 9 },
  { x: 365, y: 387, r: 4 }, { x: 378, y: 381, r: 7.9 }, { x: 391, y: 375, r: 4.8 },
]
const SOAP = { offset: .34, highlight: .16, halo: .83, glint: 1.1, edge: .9 }

function paintBubble(ctx: CanvasRenderingContext2D, { x, y, r }: (typeof FOAM)[number], night: boolean): void {
  const glass = ctx.createRadialGradient(x - r * SOAP.offset, y - r * SOAP.offset, 0, x, y, r)
  glass.addColorStop(0, night ? '#a0def28a' : '#fffbe1ba')
  glass.addColorStop(SOAP.halo, '#59ccd751')
  glass.addColorStop(1, night ? '#aaddff98' : '#d6fbf8d0')
  fillArtEllipse(ctx, { x, y, rx: r, ry: r }, glass)
  ctx.strokeStyle = night ? '#d4effa8a' : '#f8ffeece'
  ctx.lineWidth = SOAP.edge
  ctx.stroke()
  fillArtEllipse(ctx, {
    x: x - r * SOAP.offset, y: y - r * SOAP.offset, rx: r * SOAP.highlight, ry: SOAP.glint,
  }, night ? '#c9f5e8a0' : '#ffffffec')
}

function paintPuddle(ctx: CanvasRenderingContext2D, night: boolean): void {
  const pool = new Path2D(WATER.shape)
  const { x, y, radius } = WATER.focus
  const water = ctx.createRadialGradient(x, y, 0, x, y, radius)
  water.addColorStop(0, night ? '#152d59f4' : '#215a81ed')
  water.addColorStop(WATER.stops.shoulder, night ? '#275171e7' : '#377fa0db')
  water.addColorStop(WATER.stops.edge, night ? '#4b819ba0' : '#6bb8c3a3')
  water.addColorStop(1, night ? '#91c1d38a' : '#a7e6de92')
  ctx.fillStyle = water
  ctx.fill(pool)
  ctx.strokeStyle = '#24516369'
  ctx.lineWidth = WATER.width.outline
  ctx.stroke(pool)
  ctx.strokeStyle = night ? '#9de0e472' : '#edffebb8'
  ctx.lineWidth = WATER.width.lip
  ctx.stroke(pool)
  ctx.stroke(new Path2D(WATER.wetEdge))
  ctx.fillStyle = night ? '#a7d5ea46' : '#cffbed63'
  ctx.fill(new Path2D(WATER.reflection))
  ctx.strokeStyle = night ? '#aee9ea70' : '#d7ffffa1'
  ctx.lineWidth = WATER.width.ripple
  ctx.stroke(new Path2D(WATER.ripples))
  for (const bubble of FOAM) paintBubble(ctx, bubble, night)
}

const DRAIN = { x: 453, y: 306, rx: 24, ry: 23, rim: 3, center: 16, shadow: .77 }
const DRAIN_SLOTS = 'M -10 -9 V 10 M -5 -12 V 13 M 0 -13 V 13 M 5 -12 V 13 M 10 -9 V 10'
const DRAIN_ATTENUATION = .74
const DRAIN_FLOWS = 'M 411 292 Q 416 280 427 277 M 472 275 Q 483 285 483 293 M 478 327 Q 472 340 458 341 M 424 328 Q 416 323 412 316 M 441 350 Q 427 348 423 343'

function paintDrain(ctx: CanvasRenderingContext2D, night: boolean): void {
  const steel = { albedo: '#a6b9b6', finish: 'skin' } as const
  softArtShadow(ctx, { ...DRAIN, rx: DRAIN.rx + DRAIN.rim, ry: DRAIN.ry + DRAIN.rim }, night, DRAIN.shadow)
  fillArtEllipse(ctx, DRAIN, reliefFill(ctx, DRAIN, steel, night))
  const center = { ...DRAIN, rx: DRAIN.center, ry: DRAIN.center }
  fillArtEllipse(ctx, center, reliefFill(ctx, center, steel, night, -DRAIN_ATTENUATION))
  ctx.save()
  ctx.translate(DRAIN.x, DRAIN.y)
  ctx.strokeStyle = '#172e46d9'
  ctx.lineWidth = DRAIN.rim
  ctx.lineCap = 'round'
  ctx.stroke(new Path2D(DRAIN_SLOTS))
  ctx.restore()
  ctx.strokeStyle = night ? '#a0dbee91' : '#e2ffffb1'
  ctx.lineWidth = WATER.width.ripple
  ctx.stroke(new Path2D(DRAIN_FLOWS))
}

const HOSES = [
  {
    core: '#3d91ad', lighting: '#7ec6cc', braid: '#30496d',
    route: 'M 58 292 C 101 296 113 337 116 388 C 120 438 177 469 225 457 C 292 440 274 373 230 376 C 201 378 203 421 243 439 C 300 467 357 461 403 450 C 473 432 476 396 534 390 C 578 386 621 423 675 400 C 715 382 704 333 700 303',
    taps: [{ x: 58, y: 292, angle: -1.37 }, { x: 700, y: 303, angle: -.14 }],
  },
  {
    core: '#b76259', lighting: '#ebaf8a', braid: '#72414b',
    route: 'M 64 236 C 126 229 127 295 159 319 C 197 347 239 320 234 282 C 229 248 187 253 180 283 C 164 343 258 351 273 398 C 292 460 377 485 448 471 C 506 460 533 416 582 421 C 617 424 652 448 691 425 C 739 397 728 337 735 292 C 739 264 719 242 689 244',
    taps: [{ x: 64, y: 236, angle: -1.78 }, { x: 689, y: 244, angle: -1.64 }],
  },
] as const
const HOSE = { rim: 11, center: 7.5, gleam: 2.5, edge: 1.1, shift: 1.65, braidStitch: 2, braidGap: 4.8, shadowY: 5 }
const HOSE_SHADOW = [
  { width: 21, ink: '#12283712' }, { width: 16, ink: '#12283727' }, { width: 11, ink: '#12283744' },
]
const TAP = {
  base: { x: 0, y: -16, rx: 20, ry: 20 },
  shadow: { x: 4, y: -10, rx: 25, ry: 24 },
  body: 'M -6 6 Q -8 6 -8 2 V -16 Q -8 -22 -3 -23 H 3 Q 8 -22 8 -16 V 2 Q 8 6 5 6 Z',
  cross: 'M -12 -21 H -4 L -3 -27 H 3 L 4 -21 H 12 Q 15 -21 15 -18 Q 15 -14 11 -14 H 4 L 3 -9 H -3 L -4 -14 H -11 Q -15 -14 -15 -18 Q -15 -21 -12 -21 Z',
  glint: 'M -6 1 V -10 M -12 -19 H -3 M 4 -19 H 12 M -2 -24 H 2',
  coupling: 'M -8 1 H 8 M -8 4 H 8',
  index: { x: 0, y: -18, rx: 3.5, ry: 3.5 },
  indicator: { x: 0, y: -18, rx: 31, ry: 31, middle: .33 },
  steel: '#b7c9c7', edge: '#677681', shadowAlpha: .57, chrome: 1.6, nut: 2.1,
}

function paintTapGlow(ctx: CanvasRenderingContext2D, color: string): void {
  const { x, y, rx, middle } = TAP.indicator
  const glow = ctx.createRadialGradient(x, y, 0, x, y, rx)
  glow.addColorStop(0, `${color}ae`)
  glow.addColorStop(middle, `${color}49`)
  glow.addColorStop(1, `${color}00`)
  fillArtEllipse(ctx, TAP.indicator, glow)
}

function paintTap(ctx: CanvasRenderingContext2D, tap: (typeof HOSES)[number]['taps'][number], hose: (typeof HOSES)[number], night: boolean): void {
  ctx.save()
  ctx.translate(tap.x, tap.y)
  ctx.rotate(tap.angle)
  if (night) paintTapGlow(ctx, hose.lighting)
  softArtShadow(ctx, TAP.shadow, night, TAP.shadowAlpha)
  fillArtEllipse(ctx, TAP.base, flatArtColor(TAP.edge, night))
  const steel = reliefFill(ctx, TAP.base, { albedo: TAP.steel, finish: 'skin' }, night)
  ctx.fillStyle = steel
  ctx.fill(new Path2D(TAP.body))
  ctx.fill(new Path2D(TAP.cross))
  ctx.strokeStyle = night ? '#c9edfcbb' : '#fcfffde5'
  ctx.lineWidth = TAP.chrome
  ctx.stroke(new Path2D(TAP.glint))
  ctx.strokeStyle = flatArtColor(TAP.edge, night)
  ctx.lineWidth = TAP.nut
  ctx.stroke(new Path2D(TAP.coupling))
  fillArtEllipse(ctx, TAP.index, hose.lighting)
  ctx.restore()
}

function paintHose(ctx: CanvasRenderingContext2D, hose: (typeof HOSES)[number], night: boolean): void {
  const route = new Path2D(hose.route)
  ctx.save()
  ctx.lineCap = 'round'
  ctx.save()
  ctx.translate(0, HOSE.shadowY)
  for (const shadow of HOSE_SHADOW) {
    ctx.strokeStyle = shadow.ink
    ctx.lineWidth = shadow.width
    ctx.stroke(route)
  }
  ctx.restore()
  ctx.strokeStyle = flatArtColor(hose.braid, night)
  ctx.lineWidth = HOSE.rim
  ctx.stroke(route)
  ctx.strokeStyle = flatArtColor(hose.core, night)
  ctx.lineWidth = HOSE.center
  ctx.stroke(route)
  ctx.strokeStyle = flatArtColor(hose.braid, night)
  ctx.setLineDash([HOSE.braidStitch, HOSE.braidGap])
  ctx.lineWidth = HOSE.edge
  ctx.stroke(route)
  ctx.translate(0, -HOSE.shift)
  ctx.strokeStyle = flatArtColor(hose.lighting, night)
  ctx.lineWidth = HOSE.gleam
  ctx.stroke(route)
  ctx.restore()
  for (const tap of hose.taps) paintTap(ctx, tap, hose, night)
}

const LINE = {
  path: 'M -112 58 C -64 64 -30 88 0 105 C 112 169 182 184 292 134 C 402 84 440 58 512 66 C 586 74 656 41 768 105 C 806 127 839 143 880 155',
  shadow: 16, width: 3.6, glint: 1.25, edge: 1.25,
}
const LINE_SHADE = [
  { width: 11, ink: '#203d4e14' }, { width: 7, ink: '#203d4e25' }, { width: 4, ink: '#203d4e48' },
]
const TOWEL = 'M -51 0 C -24 5 23 3 50 -1 C 48 28 62 54 54 85 C 24 77 4 97 -18 87 Q -31 81 -56 87 C -52 59 -62 31 -51 0 Z'
const TOWEL_STRIPES = 'M -57 15 Q -27 20 0 16 Q 27 11 56 15 M -59 24 Q -21 30 2 24 Q 28 19 56 24 M -61 61 Q -27 58 -5 66 Q 17 75 33 65 L 62 65 M -61 73 Q -34 70 -7 77 Q 21 86 35 76 L 62 77'
const TOWEL_FOLDS = 'M -35 1 C -45 29 -35 58 -41 87 M -18 2 C -9 38 -29 61 -18 88 M 19 2 C 6 29 26 62 15 89 M 39 1 C 32 30 44 46 41 83'
const TOWEL_HEM = 'M -47 5 Q -17 8 14 7 L 47 4 M -53 82 Q -34 77 -18 83 Q 1 92 19 84 Q 37 77 51 81'
const SHIRT = 'M -22 -4 Q 0 3 23 -5 L 51 10 Q 59 15 71 13 L 66 38 Q 53 37 36 30 Q 41 64 35 91 Q 16 84 -3 89 Q -20 92 -39 87 L -38 31 Q -48 36 -65 34 L -71 14 Q -59 17 -46 8 Z'
const SHIRT_STRIPES = 'M -69 19 Q -39 20 -25 16 Q 5 23 33 17 Q 52 24 70 21 M -73 27 Q -48 27 -34 24 Q -3 29 34 25 Q 49 31 69 29 M -44 58 Q -22 59 -9 56 Q 15 51 43 57 M -44 68 Q -21 69 -8 65 Q 15 60 43 66'
const SHIRT_FOLDS = 'M -41 12 Q -49 24 -39 32 M -23 11 C -30 33 -22 63 -26 86 M 3 11 Q 13 49 4 85 M 25 7 Q 23 44 29 62 L 27 87 M 49 12 Q 46 25 38 29'
const SHIRT_HEM = 'M -37 82 Q -19 86 -1 83 Q 18 78 34 86 M -21 -1 Q -17 12 0 12 Q 18 11 22 -3'
const TOWEL_ART = { shape: TOWEL, stripes: TOWEL_STRIPES, folds: TOWEL_FOLDS, hem: TOWEL_HEM }
const SHIRT_ART = { shape: SHIRT, stripes: SHIRT_STRIPES, folds: SHIRT_FOLDS, hem: SHIRT_HEM }
const CLOTHES = [
  { x: 93, y: 149, angle: .32, scale: .92, cloth: '#e4c98f', stripe: '#ba7358', art: TOWEL_ART },
  { x: 245, y: 151, angle: -.33, scale: 1.04, cloth: '#7b9aae', stripe: '#e1ddd0', art: SHIRT_ART },
  { x: 402, y: 85, angle: -.36, scale: .87, cloth: '#c58b94', stripe: '#f4d2a9', art: TOWEL_ART },
  { x: 557, y: 68, angle: -.05, scale: 1.04, cloth: '#e2d5b8', stripe: '#8898be', art: SHIRT_ART },
  { x: 702, y: 74, angle: .34, scale: .76, cloth: '#7eaaa1', stripe: '#e8e1bc', art: TOWEL_ART },
]
const LAUNDRY = {
  bounds: { x: 0, y: 39, rx: 59, ry: 52 }, shadow: { x: 10, y: 20, alpha: .37 },
  edge: 1.2, stripe: 5.4, foldShade: 5.7, foldLight: 1.4, highlight: -2.4, stitch: 2.5, stitchGap: 3,
  shadowWidth: 11,
  leftPeg: -31, rightPeg: 30,
}
const PEG = {
  base: 'M -3 -8 Q 0 -9 3 -8 L 3 10 Q 0 12 -3 10 Z',
  edge: 'M 2 -7 L 2 9 M -2 -1 H 2',
  bounds: { x: 0, y: 0, rx: 5, ry: 10 },
}

function paintGarmentShadow(ctx: CanvasRenderingContext2D, garment: (typeof CLOTHES)[number], night: boolean): void {
  const { x, y, alpha } = LAUNDRY.shadow
  ctx.save()
  ctx.translate(garment.x + x, garment.y + y)
  ctx.rotate(garment.angle)
  ctx.scale(garment.scale, garment.scale)
  softArtShadow(ctx, LAUNDRY.bounds, night, alpha)
  ctx.fillStyle = night ? '#12283c50' : '#354b524b'
  ctx.fill(new Path2D(garment.art.shape))
  ctx.strokeStyle = '#12293d2a'
  ctx.lineWidth = LAUNDRY.shadowWidth
  ctx.stroke(new Path2D(garment.art.shape))
  ctx.restore()
}

function paintGarmentDetails(ctx: CanvasRenderingContext2D, garment: (typeof CLOTHES)[number], night: boolean): void {
  const folds = new Path2D(garment.art.folds)
  ctx.strokeStyle = reliefFill(ctx, LAUNDRY.bounds, { albedo: garment.stripe, finish: 'cloth' }, night)
  ctx.lineWidth = LAUNDRY.stripe
  ctx.stroke(new Path2D(garment.art.stripes))
  ctx.strokeStyle = '#543e5840'
  ctx.lineWidth = LAUNDRY.foldShade
  ctx.stroke(folds)
  ctx.save()
  ctx.translate(LAUNDRY.highlight, 0)
  ctx.strokeStyle = night ? '#b3dcdd58' : '#fff3d971'
  ctx.lineWidth = LAUNDRY.foldLight
  ctx.stroke(folds)
  ctx.restore()
  ctx.lineWidth = LAUNDRY.edge
  ctx.setLineDash([LAUNDRY.stitch, LAUNDRY.stitchGap])
  ctx.stroke(new Path2D(garment.art.hem))
}

function paintPegs(ctx: CanvasRenderingContext2D, night: boolean): void {
  for (const x of [LAUNDRY.leftPeg, LAUNDRY.rightPeg]) {
    ctx.save()
    ctx.translate(x, 0)
    ctx.fillStyle = reliefFill(ctx, PEG.bounds, { albedo: '#db9c60', finish: 'cloth' }, night)
    ctx.fill(new Path2D(PEG.base))
    ctx.lineWidth = LAUNDRY.edge
    ctx.strokeStyle = '#5a3e3ca0'
    ctx.stroke(new Path2D(PEG.edge))
    ctx.restore()
  }
}

function paintGarment(ctx: CanvasRenderingContext2D, garment: (typeof CLOTHES)[number], night: boolean): void {
  const fabric = new Path2D(garment.art.shape)
  ctx.save()
  ctx.translate(garment.x, garment.y)
  ctx.rotate(garment.angle)
  ctx.scale(garment.scale, garment.scale)
  ctx.fillStyle = reliefFill(ctx, LAUNDRY.bounds, { albedo: garment.cloth, finish: 'cloth' }, night)
  ctx.fill(fabric)
  ctx.save()
  ctx.clip(fabric)
  paintGarmentDetails(ctx, garment, night)
  ctx.restore()
  paintPegs(ctx, night)
  ctx.restore()
}

function paintWashingLine(ctx: CanvasRenderingContext2D, night: boolean): void {
  const cord = new Path2D(LINE.path)
  ctx.save()
  ctx.translate(0, LINE.shadow)
  for (const layer of LINE_SHADE) {
    ctx.lineWidth = layer.width
    ctx.strokeStyle = layer.ink
    ctx.stroke(cord)
  }
  ctx.restore()
  for (const garment of CLOTHES) paintGarmentShadow(ctx, garment, night)
  ctx.lineWidth = LINE.width
  ctx.strokeStyle = flatArtColor('#5c6154', night)
  ctx.stroke(cord)
  ctx.save()
  ctx.translate(0, -LINE.edge)
  ctx.strokeStyle = flatArtColor('#e3d0ab', night)
  ctx.lineWidth = LINE.glint
  ctx.stroke(cord)
  ctx.restore()
  for (const garment of CLOTHES) paintGarment(ctx, garment, night)
}

export function drawWashHouse(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  paintCeramic(ctx, night)
  paintPuddle(ctx, night)
  paintDrain(ctx, night)
  for (const hose of HOSES) paintHose(ctx, hose, night)
  paintWashingLine(ctx, night)
  ctx.restore()
}
