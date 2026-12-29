import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const QUILT = { width: 768, height: 512, cellWidth: 192, cellHeight: 128 }
const PANEL = { x: 95, y: 59, rx: 94, ry: 74, depth: .64 }
const CUSHION = 'M 13 4 Q 48 1 90 3 Q 140 1 178 4 Q 188 5 188 17 Q 192 59 188 110 Q 188 122 175 124 Q 138 126 96 124 Q 48 127 14 124 Q 4 123 4 111 Q 0 69 4 16 Q 5 5 13 4 Z'
const SEAM = 'M 17 9 Q 48 6 90 8 Q 140 6 175 9 Q 183 10 183 20 Q 187 61 183 108 Q 183 117 173 118 Q 138 121 96 119 Q 48 122 17 119 Q 10 118 10 109 Q 5 65 10 18 Q 10 10 17 9 Z'
const BINDING_HIGHLIGHT = 'M 10 99 Q 6 65 10 21 Q 11 10 23 10 Q 46 7 78 9 Q 104 10 130 8 M 155 9 L 173 10 Q 180 11 182 18'
const CORNER_CREASES = 'M 8 15 Q 14 23 37 25 M 14 9 Q 20 15 22 21 M 172 10 Q 171 25 152 28 M 184 17 Q 176 20 172 29 M 9 106 Q 20 101 38 107 M 17 119 Q 21 111 29 108 M 180 113 Q 172 104 153 106 M 174 121 Q 165 114 161 109'
const DIAMONDS = 'M 9 35 Q 48 60 92 118 M 10 82 Q 50 60 91 9 M 91 9 Q 137 27 184 74 M 92 118 Q 135 67 182 28 M 38 10 Q 64 24 95 55 Q 117 77 154 118 M 39 119 Q 70 88 101 64 Q 132 42 156 9'
const CHANNELS = 'M 15 33 Q 73 27 103 32 T 177 32 M 11 48 Q 58 41 104 47 T 185 49 M 11 80 Q 58 73 104 79 T 185 78 M 14 96 Q 60 88 105 94 T 180 94'
const FAN = 'M 18 104 Q 50 32 95 17 Q 144 27 173 105 M 47 114 Q 61 47 95 29 Q 128 51 147 114 M 75 117 Q 76 79 97 57 Q 118 77 118 117 M 98 64 Q 91 83 96 111'
const PETALS = 'M 94 18 C 117 15 126 38 108 64 C 143 50 167 57 171 70 C 168 85 145 90 108 73 C 125 99 119 113 96 113 C 79 114 69 94 84 73 C 54 88 28 85 23 70 C 28 54 53 52 85 64 C 71 42 77 22 94 18 Z'
const FABRIC = [
  { color: '#ab6c78', quilting: DIAMONDS }, { color: '#b5584f', quilting: FAN },
  { color: '#4f7982', quilting: CHANNELS }, { color: '#996779', quilting: PETALS },
  { color: '#cb8867', quilting: CHANNELS }, { color: '#a65e62', quilting: DIAMONDS },
  { color: '#618b88', quilting: FAN }, { color: '#826574', quilting: CHANNELS },
  { color: '#986279', quilting: PETALS }, { color: '#4a7980', quilting: DIAMONDS },
  { color: '#b97b74', quilting: CHANNELS }, { color: '#a9615b', quilting: FAN },
  { color: '#67918d', quilting: CHANNELS }, { color: '#aa6f62', quilting: PETALS },
  { color: '#926475', quilting: DIAMONDS }, { color: '#ba7866', quilting: FAN },
]
const STITCH = {
  piping: 6.2, pipingThread: 2.2, edge: 1.25, seam: 1.15, seamStitch: 3.1, seamGap: 3.7,
  quilting: 2.55, quiltingThread: .86, quiltingStitch: 4.1, quiltingGap: 2.4, corner: 1.7, highlightOffset: -1.4,
}
const SEAM_DASH = [STITCH.seamStitch, STITCH.seamGap]

function paintPanelStitching(ctx: CanvasRenderingContext2D, quilting: Path2D, night: boolean): void {
  ctx.strokeStyle = '#45263063'
  ctx.lineWidth = STITCH.quilting
  ctx.stroke(quilting)
  ctx.strokeStyle = '#3a202e62'
  ctx.lineWidth = STITCH.corner
  ctx.stroke(new Path2D(CORNER_CREASES))
  ctx.save()
  ctx.translate(0, STITCH.highlightOffset)
  ctx.strokeStyle = night ? '#c0cbd860' : '#ffe9c886'
  ctx.lineWidth = STITCH.quiltingThread
  ctx.setLineDash([STITCH.quiltingStitch, STITCH.quiltingGap])
  ctx.stroke(quilting)
  ctx.restore()
  ctx.strokeStyle = night ? '#dbbed88b' : '#ffdcc89e'
  ctx.lineWidth = STITCH.seam
  ctx.setLineDash(SEAM_DASH)
  ctx.stroke(new Path2D(SEAM))
  ctx.setLineDash([])
}

function paintPanel(ctx: CanvasRenderingContext2D, fabric: (typeof FABRIC)[number], night: boolean): void {
  const cushion = new Path2D(CUSHION)
  ctx.strokeStyle = flatArtColor('#48303f', night)
  ctx.lineWidth = STITCH.piping
  ctx.stroke(cushion)
  ctx.fillStyle = reliefFill(ctx, PANEL, { albedo: fabric.color, finish: 'cloth' }, night, PANEL.depth)
  ctx.fill(cushion)
  ctx.strokeStyle = reliefFill(ctx, PANEL, { albedo: fabric.color, finish: 'cloth' }, night)
  ctx.lineWidth = STITCH.pipingThread
  ctx.stroke(cushion)
  ctx.strokeStyle = night ? '#d7bbcd65' : '#ffe0be98'
  ctx.lineWidth = STITCH.edge
  ctx.stroke(new Path2D(BINDING_HIGHLIGHT))
  paintPanelStitching(ctx, new Path2D(fabric.quilting), night)
}

function paintQuilt(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.fillStyle = night ? '#211d32' : '#543744'
  ctx.fillRect(0, 0, QUILT.width, QUILT.height)
  const columns = QUILT.width / QUILT.cellWidth
  for (const [i, fabric] of FABRIC.entries()) {
    const column = i % columns
    const row = Math.floor(i / columns)
    ctx.save()
    ctx.translate(column * QUILT.cellWidth, row * QUILT.cellHeight)
    paintPanel(ctx, fabric, night)
    ctx.restore()
  }
}

interface Drape {
  readonly body: string
  readonly edge: string
  readonly fold: string
  readonly crease: string
  readonly color: string
  readonly bounds: { readonly x: number; readonly y: number; readonly rx: number; readonly ry: number }
}

const CANOPIES: readonly Drape[] = [
  {
    body: 'M -64 117 Q -34 106 0 87 C 111 25 169 29 269 78 C 365 125 449 157 529 149 C 632 139 673 140 768 87 C 813 62 841 49 868 44 L 868 129 Q 812 120 768 146 C 672 205 599 222 510 212 C 410 201 344 173 257 126 C 153 69 106 79 0 146 Q -34 167 -64 169 Z',
    edge: 'M -64 169 Q -34 167 0 146 C 106 79 153 69 257 126 C 344 173 410 201 510 212 C 599 222 672 205 768 146 Q 812 120 868 129',
    fold: 'M -60 149 Q -35 144 0 123 C 110 58 159 60 260 114 C 356 165 431 190 519 191 C 613 192 678 180 768 123 Q 819 92 868 101 M -50 126 L 0 98 C 114 37 165 44 267 92 C 372 142 445 171 524 166 C 628 160 676 152 768 98 Q 821 69 868 64',
    crease: 'M 126 54 Q 165 54 210 73 M 258 93 Q 289 111 335 130 M 405 164 Q 484 189 535 178 M 593 184 Q 634 183 684 161 M 707 155 Q 733 142 751 132',
    color: '#d47862',
    bounds: { x: 0, y: 137, rx: 0, ry: 100 },
  },
  {
    body: 'M -64 368 Q -28 377 0 394 C 106 452 193 421 258 374 C 328 320 364 318 430 341 C 528 376 632 320 768 394 C 807 415 838 426 864 427 L 864 474 Q 824 471 768 439 C 638 369 539 426 438 390 C 364 364 331 384 255 426 C 149 485 91 486 0 439 Q -35 420 -64 413 Z',
    edge: 'M -64 413 Q -35 420 0 439 C 91 486 149 485 255 426 C 331 384 364 364 438 390 C 539 426 638 369 768 439 Q 824 471 864 474',
    fold: 'M -52 403 Q -24 409 0 423 C 102 478 175 456 255 407 C 332 360 372 348 444 376 C 534 410 635 354 768 423 Q 808 445 864 459 M -55 383 Q -27 391 0 405 C 105 460 171 434 257 387 C 334 343 364 336 435 355 C 530 386 632 335 768 405 Q 819 431 864 439',
    crease: 'M 78 434 Q 134 452 192 423 M 231 411 Q 252 398 283 381 M 333 357 Q 359 340 412 356 M 487 378 Q 507 383 549 376 M 628 370 Q 683 370 718 388',
    color: '#537e86',
    bounds: { x: 0, y: 395, rx: 0, ry: 68 },
  },
]
const DRAPE_INK = { cast: 14, lower: 3.8, depth: .82, ridgeLight: 2.9, stitch: 1.25, crease: 1.4 }
const DRAPE_SHADOW = [
  { width: 53, ink: '#261d3116' }, { width: 36, ink: '#261d3122' }, { width: 22, ink: '#261d313f' }, { width: 10, ink: '#261d3159' },
]
const RIDGE_SHADE = [{ width: 20, ink: '#30263710' }, { width: 13, ink: '#3026371e' }, { width: 7, ink: '#30263729' }]

function paintDrapeShadow(ctx: CanvasRenderingContext2D, edge: Path2D): void {
  ctx.save()
  ctx.translate(0, DRAPE_INK.cast)
  for (const { width, ink } of DRAPE_SHADOW) {
    ctx.strokeStyle = ink
    ctx.lineWidth = width
    ctx.stroke(edge)
  }
  ctx.restore()
}

function paintDrapeFolds(ctx: CanvasRenderingContext2D, drape: Drape, night: boolean): void {
  const ridge = new Path2D(drape.fold)
  for (const { width, ink } of RIDGE_SHADE) {
    ctx.strokeStyle = ink
    ctx.lineWidth = width
    ctx.stroke(ridge)
  }
  ctx.save()
  ctx.translate(0, STITCH.highlightOffset)
  ctx.strokeStyle = night ? '#c3b2cd4b' : '#ffe0b869'
  ctx.lineWidth = DRAPE_INK.ridgeLight
  ctx.stroke(ridge)
  ctx.strokeStyle = night ? '#cfe2de65' : '#ffdab58d'
  ctx.lineWidth = DRAPE_INK.crease
  ctx.stroke(new Path2D(drape.crease))
  ctx.restore()
}

function paintDrape(ctx: CanvasRenderingContext2D, drape: Drape, night: boolean): void {
  const edge = new Path2D(drape.edge)
  const body = new Path2D(drape.body)
  paintDrapeShadow(ctx, edge)
  ctx.fillStyle = reliefFill(ctx, drape.bounds, { albedo: drape.color, finish: 'cloth' }, night, DRAPE_INK.depth)
  ctx.fill(body)
  ctx.save()
  ctx.clip(body)
  paintDrapeFolds(ctx, drape, night)
  ctx.restore()
  ctx.strokeStyle = '#482c4099'
  ctx.lineWidth = DRAPE_INK.lower
  ctx.stroke(edge)
  ctx.strokeStyle = night ? '#d5c0c683' : '#ffdcc499'
  ctx.setLineDash(SEAM_DASH)
  ctx.lineWidth = DRAPE_INK.stitch
  ctx.stroke(edge)
  ctx.setLineDash([])
}

const BUNTING = {
  path: 'M -45 215 Q -26 216 0 209 C 122 175 146 159 258 204 C 347 240 415 275 512 266 C 619 257 661 239 768 209 Q 798 201 825 195',
  shadow: 10, width: 2.8, highlight: 1, glintOffset: -1, pennantShade: .46,
  pennant: 'M -13 0 Q -3 2 13 0 Q 8 13 -2 30 Q -9 17 -13 0 Z',
  seam: 'M -10 3 Q -7 15 -2 25 L 9 3',
  pennantBounds: { x: 0, y: 12, rx: 15, ry: 21 },
  dropShadow: { x: 4, y: 22, rx: 20, ry: 20 },
}
const PENNANTS = [
  { x: 35, y: 199, color: '#d78975', angle: -.26 }, { x: 89, y: 184, color: '#7fb2a8', angle: -.24 },
  { x: 145, y: 177, color: '#cfb784', angle: .04 }, { x: 210, y: 187, color: '#cb8a98', angle: .31 },
  { x: 274, y: 210, color: '#85a4ae', angle: .34 }, { x: 338, y: 237, color: '#db9a6f', angle: .34 },
  { x: 401, y: 259, color: '#c48185', angle: .17 }, { x: 467, y: 267, color: '#dcb175', angle: .01 },
  { x: 531, y: 264, color: '#71a6a2', angle: -.11 }, { x: 594, y: 255, color: '#e0a478', angle: -.17 },
  { x: 658, y: 240, color: '#cc8987', angle: -.26 }, { x: 721, y: 222, color: '#82a3ab', angle: -.28 },
]
const BULBS = [
  { x: 14, y: 205 }, { x: 61, y: 192 }, { x: 118, y: 178 }, { x: 179, y: 180 },
  { x: 243, y: 198 }, { x: 307, y: 224 }, { x: 372, y: 249 }, { x: 434, y: 265 },
  { x: 499, y: 267 }, { x: 562, y: 261 }, { x: 627, y: 248 }, { x: 690, y: 231 }, { x: 747, y: 215 },
]
const LIGHT = {
  glow: 33, centerY: 4, dayGlow: .1, nightGlow: .65, mid: .42,
  backdrop: { rx: 4.3, ry: 5.6 }, glass: { rx: 3.25, ry: 4.4 }, filament: { rx: 1.1, ry: 1.9 },
  cap: { radius: 2.2, height: 4.3 },
}

function paintPennant(ctx: CanvasRenderingContext2D, pennant: (typeof PENNANTS)[number], night: boolean): void {
  ctx.save()
  ctx.translate(pennant.x, pennant.y)
  ctx.rotate(pennant.angle)
  softArtShadow(ctx, BUNTING.dropShadow, night, BUNTING.pennantShade)
  ctx.fillStyle = reliefFill(ctx, BUNTING.pennantBounds, { albedo: pennant.color, finish: 'cloth' }, night)
  ctx.fill(new Path2D(BUNTING.pennant))
  ctx.lineWidth = DRAPE_INK.stitch
  ctx.strokeStyle = night ? '#d8d4bd91' : '#ffe6bcaa'
  ctx.setLineDash(SEAM_DASH)
  ctx.stroke(new Path2D(BUNTING.seam))
  ctx.restore()
}

function paintBuntingCord(ctx: CanvasRenderingContext2D, night: boolean): void {
  const cord = new Path2D(BUNTING.path)
  ctx.save()
  ctx.translate(0, BUNTING.shadow)
  ctx.strokeStyle = '#27203464'
  ctx.lineWidth = BUNTING.width
  ctx.stroke(cord)
  ctx.restore()
  ctx.strokeStyle = flatArtColor('#5b4449', night)
  ctx.lineWidth = BUNTING.width
  ctx.stroke(cord)
  ctx.save()
  ctx.translate(0, BUNTING.glintOffset)
  ctx.strokeStyle = flatArtColor('#deb28b', night)
  ctx.lineWidth = BUNTING.highlight
  ctx.stroke(cord)
  ctx.restore()
}

function paintBulbGlow(ctx: CanvasRenderingContext2D, x: number, y: number, night: boolean): void {
  const glow = ctx.createRadialGradient(x, y, 0, x, y, LIGHT.glow)
  glow.addColorStop(0, `rgba(255,181,99,${night ? LIGHT.nightGlow : LIGHT.dayGlow})`)
  glow.addColorStop(LIGHT.mid, night ? '#ffbe702f' : '#ffd59b0d')
  glow.addColorStop(1, '#ff9a5300')
  fillArtEllipse(ctx, { x, y, rx: LIGHT.glow, ry: LIGHT.glow }, glow)
}

function paintBulb(ctx: CanvasRenderingContext2D, bulb: (typeof BULBS)[number], night: boolean): void {
  const x = bulb.x
  const y = bulb.y + LIGHT.centerY
  fillArtEllipse(ctx, { x, y, ...LIGHT.backdrop }, '#503247aa')
  fillArtEllipse(ctx, { x, y, ...LIGHT.glass }, night ? '#ffe3a5' : '#efb973')
  fillArtEllipse(ctx, { x, y, ...LIGHT.filament }, night ? '#ffffdb' : '#fff5bb')
  ctx.fillStyle = flatArtColor('#786661', night)
  ctx.fillRect(x - LIGHT.cap.radius, y - LIGHT.glass.ry, LIGHT.cap.radius + LIGHT.cap.radius, LIGHT.cap.height)
}

function paintGarland(ctx: CanvasRenderingContext2D, night: boolean): void {
  paintBuntingCord(ctx, night)
  for (const pennant of PENNANTS) paintPennant(ctx, pennant, night)
  for (const bulb of BULBS) {
    const y = bulb.y + LIGHT.centerY
    paintBulbGlow(ctx, bulb.x, y, night)
    // The pools at both ends extend onto the neighbor of this repeating panel.
    if (bulb.x + LIGHT.glow > QUILT.width) paintBulbGlow(ctx, bulb.x - QUILT.width, y, night)
    if (bulb.x < LIGHT.glow) paintBulbGlow(ctx, bulb.x + QUILT.width, y, night)
  }
  for (const bulb of BULBS) paintBulb(ctx, bulb, night)
}

export function drawFortCamp(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  paintQuilt(ctx, night)
  for (const drape of CANOPIES) paintDrape(ctx, drape, night)
  paintGarland(ctx, night)
  ctx.restore()
}
