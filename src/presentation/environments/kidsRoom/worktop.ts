import { fillArtEllipse, flatArtColor, reliefFill, softArtShadow } from '../zoneArtMaterials'

const TILE = { width: 768, height: 512 }
const HALF = .5

const WOOD = {
  boardHeight: 64,
  base: '#9f6b4c',
  stops: { lit: .10, middle: .65 },
  boards: [
    { light: '#d5a26c', middle: '#c08c5d', dark: '#9f6b4c', offset: 0 },
    { light: '#e0ae78', middle: '#ce9866', dark: '#b58458', offset: 11 },
    { light: '#cca171', middle: '#be8d63', dark: '#a57250', offset: -8 },
    { light: '#e0ae78', middle: '#cb9365', dark: '#ad7750', offset: 9 },
    { light: '#d39a63', middle: '#c18a58', dark: '#9e6744', offset: -4 },
    { light: '#dfab72', middle: '#c9905c', dark: '#ab7550', offset: 5 },
    { light: '#d2a06d', middle: '#c18e64', dark: '#ac7752', offset: -7 },
    { light: '#d5a373', middle: '#c18f67', dark: '#9f6b4c', offset: 2 },
  ],
  grain: [
    'M0 16 C115 14 172 21 227 17 S331 11 403 16 S566 18 634 15 S710 16 768 16',
    'M0 23 C52 23 115 27 206 25 S279 18 352 23 S448 34 522 26 S653 23 768 23',
    'M0 37 C103 36 161 40 236 43 S358 42 420 39 S528 31 584 35 S710 37 768 37',
    'M0 48 C101 49 177 58 258 50 S410 47 502 50 S673 47 768 48',
  ],
  paleGrain: 'M0 30 C133 30 194 36 317 30 S559 28 768 30 M0 55 C123 57 288 48 396 53 S674 55 768 55',
  join: { highlightY: 1, height: 1.3, shade: 'rgba(78,36,27,.40)', shine: 'rgba(255,211,148,.34)' },
  knots: [
    { x: 67, y: 117 }, { x: 704, y: 243 }, { x: 84, y: 357 }, { x: 551, y: 477 },
  ],
  knot: 'M-34 1 C-22 -1 -14 -9 -3 -7 S24 -1 35 2 C20 3 9 7 -1 6 S-19 3 -34 1 Z M-16 1 Q-3 -6 14 1 Q-1 4 -16 1 Z',
}

function paintBoard(ctx: CanvasRenderingContext2D, night: boolean, board: typeof WOOD.boards[number], y: number): void {
  const { boardHeight, stops, join } = WOOD
  const tint = ctx.createLinearGradient(0, y, 0, y + boardHeight)
  tint.addColorStop(0, flatArtColor(board.dark, night))
  tint.addColorStop(stops.lit, flatArtColor(board.light, night))
  tint.addColorStop(stops.middle, flatArtColor(board.middle, night))
  tint.addColorStop(1, flatArtColor(board.dark, night))
  ctx.fillStyle = tint
  ctx.fillRect(0, y, TILE.width, boardHeight)
  ctx.fillStyle = join.shade
  ctx.fillRect(0, y, TILE.width, join.height)
  ctx.fillStyle = join.shine
  ctx.fillRect(0, y + join.highlightY, TILE.width, join.height)
}

function paintWoodGrain(ctx: CanvasRenderingContext2D, y: number, shift: number): void {
  const { paleGrain } = WOOD
  ctx.save()
  ctx.translate(0, y + shift * HALF)
  ctx.strokeStyle = 'rgba(104,57,38,.18)'
  ctx.lineWidth = 1
  for (const trace of WOOD.grain) ctx.stroke(new Path2D(trace))
  ctx.strokeStyle = 'rgba(245,199,151,.24)'
  ctx.stroke(new Path2D(paleGrain))
  ctx.restore()
}

function drawWorkSurface(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { boards, boardHeight, knot, knots } = WOOD
  ctx.fillStyle = flatArtColor(WOOD.base, night)
  ctx.fillRect(0, 0, TILE.width, TILE.height)
  for (const [index, board] of boards.entries()) {
    const y = index * boardHeight
    paintBoard(ctx, night, board, y)
    paintWoodGrain(ctx, y, board.offset)
  }
  const graining = new Path2D(knot)
  ctx.strokeStyle = 'rgba(92,48,31,.30)'
  for (const point of knots) {
    ctx.save()
    ctx.translate(point.x, point.y)
    ctx.stroke(graining)
    ctx.restore()
  }
}

interface Sheet {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly color: string
  readonly shape: string
  readonly tape: readonly TapePosition[]
  readonly artwork: (ctx: CanvasRenderingContext2D, night: boolean) => void
}

interface TapePosition {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly color: string
}

const PAPER = {
  grid: { left: -165, right: 166, top: -144, bottom: 144, step: 13, boldStep: 65, light: .7, bold: 1.2 },
  body: { x: 0, y: 0, rx: 152, ry: 129 },
  shadow: { x: 11, y: 12, rx: 163, ry: 138, alpha: .4 },
  casting: { x: 5, y: 6, alpha: .19 },
  edge: { light: 'rgba(255,245,219,.65)', dark: 'rgba(95,72,52,.33)', width: 1.2 },
}

const MASKING = {
  shape: 'M-31 -8 L-26 -10 -13 -8 0 -9 22 -8 30 -10 28 -5 31 -1 27 3 30 6 26 10 5 8 -18 9 -30 8 -27 5 -31 2 -28 -2 Z',
  ridges: 'M-24 -5 Q-4 -2 23 -5 M-22 0 Q1 2 25 0 M-24 5 Q-8 4 22 6',
  shadow: { x: 1.5, y: 2.3 },
  ridge: { width: .8, color: 'rgba(255,243,206,.36)' },
  backing: { width: 1, color: 'rgba(101,72,49,.22)' },
  opacity: .78,
}

function drawMaskingTape(ctx: CanvasRenderingContext2D, night: boolean, tape: TapePosition): void {
  const shape = new Path2D(MASKING.shape)
  ctx.save()
  ctx.translate(tape.x, tape.y)
  ctx.rotate(tape.angle)
  ctx.save()
  ctx.translate(MASKING.shadow.x, MASKING.shadow.y)
  ctx.fillStyle = MASKING.backing.color
  ctx.fill(shape)
  ctx.restore()
  ctx.globalAlpha = MASKING.opacity
  ctx.fillStyle = flatArtColor(tape.color, night)
  ctx.fill(shape)
  ctx.lineWidth = MASKING.ridge.width
  ctx.strokeStyle = MASKING.ridge.color
  ctx.stroke(new Path2D(MASKING.ridges))
  ctx.restore()
}

function drawGrid(ctx: CanvasRenderingContext2D, night: boolean, pitch: number, width: number): void {
  const { left, right, top, bottom } = PAPER.grid
  const grid = new Path2D()
  for (let x = left; x < right; x += pitch) {
    grid.moveTo(x, top)
    grid.lineTo(x, bottom)
  }
  for (let y = top; y < bottom; y += pitch) {
    grid.moveTo(left, y)
    grid.lineTo(right, y)
  }
  ctx.lineWidth = width
  ctx.strokeStyle = night ? 'rgba(73,109,132,.23)' : 'rgba(81,132,159,.25)'
  ctx.stroke(grid)
}

function paintPaper(ctx: CanvasRenderingContext2D, night: boolean, sheet: Sheet, shape: Path2D): void {
  const { body, shadow, casting, edge } = PAPER
  softArtShadow(ctx, shadow, night, shadow.alpha)
  ctx.save()
  ctx.translate(casting.x, casting.y)
  ctx.globalAlpha = casting.alpha
  ctx.fillStyle = '#342630'
  ctx.fill(shape)
  ctx.restore()
  ctx.fillStyle = reliefFill(ctx, body, { albedo: sheet.color, finish: 'matte' }, night, HALF)
  ctx.fill(shape)
  ctx.lineWidth = edge.width
  ctx.strokeStyle = night ? edge.dark : edge.light
  ctx.stroke(shape)
}

function drawSheet(ctx: CanvasRenderingContext2D, night: boolean, sheet: Sheet): void {
  ctx.save()
  ctx.translate(sheet.x, sheet.y)
  ctx.rotate(sheet.angle)
  const shape = new Path2D(sheet.shape)
  paintPaper(ctx, night, sheet, shape)
  ctx.save()
  ctx.clip(shape)
  drawGrid(ctx, night, PAPER.grid.step, PAPER.grid.light)
  drawGrid(ctx, night, PAPER.grid.boldStep, PAPER.grid.bold)
  sheet.artwork(ctx, night)
  ctx.restore()
  for (const tape of sheet.tape) drawMaskingTape(ctx, night, tape)
  ctx.restore()
}

interface DrawingLayer {
  readonly path: string
  readonly color: string
  readonly width?: number
  readonly opacity?: number
}

function drawIllustration(ctx: CanvasRenderingContext2D, layers: readonly DrawingLayer[], night: boolean): void {
  ctx.save()
  ctx.lineCap = 'round'
  ctx.lineJoin = 'round'
  for (const { path, color, width, opacity } of layers) {
    const shape = new Path2D(path)
    const ink = flatArtColor(color, night)
    ctx.globalAlpha = opacity ?? 1
    if (width === undefined) {
      ctx.fillStyle = ink
      ctx.fill(shape)
    } else {
      ctx.lineWidth = width
      ctx.strokeStyle = ink
      ctx.stroke(shape)
    }
  }
  ctx.restore()
}

const SPACE_DRAWING = [
  { path: 'M-52 53 Q-83 85 -54 113 Q-46 99 -30 94 Q-13 88 0 60 Q-28 42 -52 53Z', color: '#f3ab44' },
  { path: 'M-49 65 Q-64 80 -60 100 Q-53 86 -41 87 Q-26 80 -17 62Z', color: '#e96043' },
  { path: 'M-22 -4 Q-49 9 -73 51 Q-62 49 -45 53 L-31 65 Q-24 82 -31 97 Q12 75 25 48Z', color: '#c64054', width: 4 },
  { path: 'M-20 3 Q-46 12 -70 50 L-50 48 -33 62 -21 67 -30 95 Q13 75 23 48Z', color: '#ed7480', opacity: .9 },
  { path: 'M-51 54 Q-36 -13 44 -64 Q56 -29 51 -3 Q42 46 -2 75Z', color: '#5294bd' },
  { path: 'M-50 52 Q-21 7 44 -62 Q47 -46 45 -29 Q24 23 -17 62Z', color: '#94c8cf', opacity: .72 },
  { path: 'M17 -44 Q32 -57 44 -65 Q52 -49 52 -34 Q31 -33 17 -44Z', color: '#b83455', width: 4.3 },
  { path: 'M17 -44 Q32 -57 44 -65 Q52 -49 52 -34 Q31 -33 17 -44Z', color: '#ed725e' },
  { path: 'M-50 56 Q-37 -12 44 -65 Q55 -35 51 -3 Q41 45 -2 75 Q-30 62 -50 56Z', color: '#3d597c', width: 3.2 },
  { path: 'M-11 -1 C-5 -16 16 -15 20 0 C25 19 4 29 -7 18 C-12 13 -13 6 -11 -1Z', color: '#3b6182' },
  { path: 'M-6 0 C1 -11 13 -9 16 2 C17 14 7 20 -1 15 C-7 12 -9 7 -6 0Z', color: '#b9d9df' },
  { path: 'M-3 4 L5 -3 M1 10 L8 2 M-42 49 L-22 27 M-38 58 L-18 36 M-13 65 L5 46', color: '#477991', width: 1.8, opacity: .66 },
  { path: 'M-117 -39 Q-136 -68 -111 -77 Q-87 -88 -77 -60 Q-74 -41 -96 -36 Q-109 -34 -117 -39Z', color: '#e3a053' },
  { path: 'M-128 -53 Q-148 -42 -137 -40 Q-121 -38 -98 -50 Q-78 -62 -69 -71 Q-64 -82 -82 -73', color: '#9b657c', width: 3.7 },
  { path: 'M-117 -50 Q-104 -46 -92 -56 M-119 -58 Q-111 -57 -99 -65 M-115 -66 L-109 -70', color: '#f3c876', width: 2.8 },
  { path: 'M87 -59 l5 -8 3 10 10 1 -8 5 1 9 -7 -6 -8 4 3 -8 -7 -6z M-100 33 l5 -7 4 8 8 1 -7 5 1 8 -7 -5 -8 4 3 -7 -6 -6z M72 67 l4 -7 2 8 9 3 -8 3 -1 9 -6 -7 -8 2 4 -6 -4 -6z', color: '#e1af4b', opacity: .88 },
  { path: 'M-79 -16 l2 9 m-6 -5 h10 M109 14 l2 9 m-6 -4 h10 M46 79 l1 9 m-5 -4 h9 M-12 -67 l1 9 m-5 -4 h9', color: '#a980b8', width: 2.6 },
]

function drawSpace(ctx: CanvasRenderingContext2D, night: boolean): void {
  drawIllustration(ctx, SPACE_DRAWING, night)
}

const RAINBOW_DRAWING = [
  { path: 'M-115 66 C-114 -3 -73 -62 -8 -65 C63 -73 106 -15 113 62', width: 15, color: '#d65a71' },
  { path: 'M-101 65 C-101 2 -65 -48 -8 -51 C55 -59 94 -9 98 62', width: 13, color: '#e28b59' },
  { path: 'M-88 61 C-85 5 -58 -34 -8 -39 C46 -46 81 -3 84 59', width: 11, color: '#efbf67' },
  { path: 'M-76 60 C-73 9 -51 -23 -7 -27 C38 -34 70 1 72 58', width: 11, color: '#72ac91' },
  { path: 'M-64 61 C-61 16 -44 -11 -7 -15 C31 -23 57 8 60 56', width: 10, color: '#649cc7' },
  { path: 'M-53 57 C-48 25 -38 2 -7 -4 C23 -10 47 15 48 54', width: 9, color: '#ac8dbb' },
  { path: 'M-117 57 C-117 -1 -70 -62 -6 -64 C57 -74 102 -17 111 48 M-102 57 C-101 -5 -62 -51 -10 -52 Q36 -60 71 -24 M-87 50 Q-75 -23 -15 -38 C34 -48 73 -16 82 43', width: 1.8, color: '#fce6c6', opacity: .48 },
  { path: 'M-134 66 Q-126 49 -111 57 Q-100 39 -86 58 Q-65 53 -56 67 Q-45 74 -57 80 Q-88 87 -129 83 Q-145 81 -134 66Z M50 66 Q55 55 71 55 Q82 38 96 51 Q112 46 118 61 Q139 60 133 78 Q98 87 64 83 Q43 84 50 66Z', color: '#719bb1', width: 2.8 },
  { path: 'M-134 66 Q-126 49 -111 57 Q-100 39 -86 58 Q-65 53 -56 67 Q-45 74 -57 80 Q-88 87 -129 83 Q-145 81 -134 66Z M50 66 Q55 55 71 55 Q82 38 96 51 Q112 46 118 61 Q139 60 133 78 Q98 87 64 83 Q43 84 50 66Z', color: '#efdcb5', opacity: .91 },
  { path: 'M97 -69 Q109 -80 119 -72 Q132 -64 120 -53 Q107 -44 98 -53 Q91 -59 97 -69Z', color: '#e5a04f' },
  { path: 'M106 -86 l-4 -7 m22 11 l8 -7 m0 21 l11 -2 m-13 14 l11 4 m-20 3 l4 10 m-15 -8 l-3 10 m-9 -12 l-9 8 m1 -26 l-9 -4 m16 -5 l-4 -11', color: '#d79543', width: 2.6 },
  { path: 'M99 -65 l3 2 m12 -6 l2 3 m-13 6 q6 5 10 -2', color: '#ba6847', width: 1.5 },
  { path: 'M-116 -37 Q-107 -51 -100 -40 Q-90 -53 -82 -38 M-83 -82 Q-75 -91 -70 -82 Q-59 -95 -53 -81', color: '#696994', width: 3.1 },
  { path: 'M-34 56 l-2 -18 m-1 8 q-10 -7 -14 0 q6 6 14 3 m1 0 q6 -9 14 -5 q-4 9 -14 9 M15 62 l2 -26 m1 13 q5 -8 12 -5 q-2 8 -13 9 m0 1 q-5 -8 -14 -5 q2 9 13 9', width: 2.8, color: '#75a07a' },
  { path: 'M-43 34 q2 -10 8 -3 q6 -6 9 3 q2 9 -9 9 q-10 -3 -8 -9Z M10 32 q2 -12 8 -4 q7 -7 10 1 q3 8 -9 10 q-11 1 -9 -7Z', color: '#d9749b' },
]

function drawRainbow(ctx: CanvasRenderingContext2D, night: boolean): void {
  drawIllustration(ctx, RAINBOW_DRAWING, night)
}

const CIRCUIT = 'M-104 62 C-145 27 -121 -28 -92 -36 C-27 -62 -41 78 20 65 Q72 58 107 15 C145 -32 102 -68 56 -48 C8 -29 11 41 -36 63 Q-75 84 -104 62Z'
const LOOPS_DRAWING = [
  { path: CIRCUIT, color: '#d994bb', width: 35, opacity: .53 },
  { path: CIRCUIT, color: '#ac5e8e', width: 3.1, opacity: .86 },
  { path: 'M-85 48 Q-98 40 -102 23 M-49 59 l-12 3 M62 38 Q80 29 93 9 M88 -36 Q59 -35 45 -21 M-71 -17 Q-57 -14 -48 10 M-12 63 Q9 75 32 72', color: '#6591b6', width: 4.5, opacity: .84 },
  { path: 'M-110 23 l7 -12 8 10 M92 24 l-1 -14 13 1 M44 -23 l-4 13 15 -1 M-56 5 l9 6 4 -11', color: '#6591b6', width: 3.6 },
  { path: 'M-118 6 l-16 -4 7 -21 16 5z M-130 -4 l15 5 m-13 -13 l15 5 m-9 -10 l-6 20 m13 -17 l-7 19', color: '#465879', width: 2.1 },
  { path: 'M-109 -59 l8 -6 2 10 8 4 -7 5 -2 9 -6 -7 -9 1 4 -7 -4 -8z M113 46 l3 -7 5 7 9 1 -5 5 2 8 -8 -3 -7 5 -1 -9 -5 -3z', color: '#e39d53' },
]

function drawLoops(ctx: CanvasRenderingContext2D, night: boolean): void {
  drawIllustration(ctx, LOOPS_DRAWING, night)
}

export const SPACE_SHEET = { x: 174, y: 150, angle: -.12 }
const SHEETS = [
  {
    ...SPACE_SHEET, color: '#f1e0b9',
    shape: 'M-146 -121 L-105 -123 -21 -121 85 -126 144 -122 147 -53 144 34 149 95 142 123 83 118 -10 123 -108 126 -146 121 -144 76 -151 23 -147 -24 -149 -83 Z',
    tape: [{ x: -127, y: -107, angle: -.58, color: '#d4ad78' }, { x: 124, y: -117, angle: .41, color: '#e7b88f' }],
    artwork: drawSpace,
  },
  {
    x: 534, y: 172, angle: .10, color: '#f0deb9',
    shape: 'M-148 -116 L-99 -118 -45 -116 28 -121 95 -120 145 -116 153 -74 150 -20 154 53 150 106 117 120 61 115 -10 121 -85 119 -148 125 -153 73 -149 7 -153 -46 Z',
    tape: [{ x: -134, y: -105, angle: .51, color: '#e8b975' }, { x: 133, y: -108, angle: -.46, color: '#dc9d84' }, { x: 133, y: 112, angle: .33, color: '#d5b07e' }],
    artwork: drawRainbow,
  },
  {
    x: 369, y: 343, angle: -.12, color: '#f5e6c2',
    shape: 'M-142 -107 L-109 -104 -52 -109 18 -103 80 -104 143 -109 145 -61 142 -18 148 35 144 84 134 105 87 104 35 109 -24 104 -84 109 -143 105 -148 52 -144 -20 -147 -57 Z',
    tape: [{ x: -126, y: -98, angle: -.36, color: '#e9b674' }, { x: 133, y: -96, angle: .57, color: '#d6b28b' }, { x: -127, y: 94, angle: .43, color: '#dc9d84' }],
    artwork: drawLoops,
  },
] as const satisfies readonly Sheet[]

interface Pencil {
  readonly x: number
  readonly y: number
  readonly angle: number
  readonly length: number
  readonly lacquer: string
  readonly highlight: string
  readonly edge: string
  readonly lead: string
}

const PENCILS = [
  { x: 66, y: 447, angle: .048, length: 302, lacquer: '#b94d7c', highlight: '#f08e9e', edge: '#85385a', lead: '#9b3962' },
  { x: 711, y: 45, angle: 1.61, length: 306, lacquer: '#558ea5', highlight: '#9bcfcb', edge: '#34607c', lead: '#315884' },
  { x: 102, y: 485, angle: -.06, length: 293, lacquer: '#dc9c46', highlight: '#f7cd75', edge: '#9d6243', lead: '#a46d36' },
] as const satisfies readonly Pencil[]

const PENCIL = {
  thickness: { top: -8, bottom: 8, lip: 4.5 },
  shade: { crest: .2, face: .47, base: .77 },
  end: { inset: 44, point: 13, flare: 6 },
  contact: { x: 7, y: 7, ry: 11.2, length: 16, alpha: .50 },
  imprints: 'M22 -2 h48 M22 2 h29 M75 -2 h5 M88 -2 h5 M101 -2 h5',
  machine: 'M3 -5 v10 M8 -5 v10 M14 -4 v8',
  ferrule: { x: 10, width: 9, tint: '#ddb07a' },
}

function paintPencilShaft(ctx: CanvasRenderingContext2D, night: boolean, pencil: Pencil): void {
  const { thickness, shade, ferrule, end } = PENCIL
  const bodyX = pencil.length - end.inset
  const shine = ctx.createLinearGradient(0, thickness.top, 0, thickness.bottom)
  shine.addColorStop(0, flatArtColor(pencil.edge, night))
  shine.addColorStop(shade.crest, flatArtColor(pencil.highlight, night))
  shine.addColorStop(shade.face, flatArtColor(pencil.lacquer, night))
  shine.addColorStop(shade.base, flatArtColor(pencil.lacquer, night))
  shine.addColorStop(1, flatArtColor(pencil.edge, night))
  ctx.fillStyle = shine
  ctx.fillRect(0, thickness.top, bodyX, thickness.bottom - thickness.top)
  ctx.fillStyle = flatArtColor(ferrule.tint, night)
  ctx.fillRect(ferrule.x, thickness.top, ferrule.width, thickness.bottom - thickness.top)
  ctx.strokeStyle = 'rgba(255,237,185,.55)'
  ctx.lineWidth = 1
  ctx.stroke(new Path2D(PENCIL.machine))
  ctx.stroke(new Path2D(PENCIL.imprints))
}

function paintPencilTip(ctx: CanvasRenderingContext2D, night: boolean, pencil: Pencil): void {
  const { top, bottom, lip } = PENCIL.thickness
  const { length } = pencil
  const { point, inset, flare } = PENCIL.end
  const join = length - inset
  const nib = length - point
  ctx.fillStyle = flatArtColor('#dfb683', night)
  ctx.fill(new Path2D(`M${join} ${top} Q${join + flare} ${top} ${nib} -2 L${length} 0 ${nib} 2 Q${join + flare} ${bottom} ${join} ${bottom} Z`))
  ctx.fillStyle = flatArtColor('#a67f5c', night)
  ctx.fill(new Path2D(`M${join} 1 L${nib} 1 ${length} 0 ${nib} 2 Q${join + flare} ${bottom} ${join} ${bottom} Z`))
  ctx.strokeStyle = flatArtColor('#edc591', night)
  ctx.stroke(new Path2D(`M${join} -${lip} Q${join + flare} -${lip} ${nib} -1`))
  ctx.fillStyle = flatArtColor(pencil.lead, night)
  ctx.fill(new Path2D(`M${nib} -2 L${length} 0 ${nib} 2 Z`))
}

function drawPencil(ctx: CanvasRenderingContext2D, night: boolean, pencil: Pencil): void {
  const { contact } = PENCIL
  const rx = (pencil.length + contact.length) * HALF
  ctx.save()
  ctx.translate(pencil.x, pencil.y)
  ctx.rotate(pencil.angle)
  softArtShadow(ctx, { x: rx + contact.x, y: contact.y, rx, ry: contact.ry }, night, contact.alpha)
  paintPencilShaft(ctx, night, pencil)
  paintPencilTip(ctx, night, pencil)
  ctx.restore()
}

const SPILL = {
  left: { x: 562, y: 403, rx: 57, ry: 32 },
  right: { x: 636, y: 458, rx: 74, ry: 35 },
  leftShape: 'M501 409 C498 396 519 383 536 382 C552 381 564 365 585 374 C600 379 589 392 611 399 C625 401 631 411 623 417 C610 430 580 417 569 426 C552 439 529 425 511 423 Q504 419 501 409Z',
  rightShape: 'M573 461 C565 450 598 441 612 437 C628 429 641 436 649 446 Q653 453 675 445 Q694 437 708 449 C720 460 706 473 693 473 Q667 469 646 482 Q623 492 605 483 Q587 473 573 461Z',
  wetEdge: 'M505 404 Q511 391 528 390 M568 379 Q583 372 590 380 M588 451 Q598 446 611 443 M657 456 Q694 439 702 451 M607 481 Q627 488 642 479',
  pigment: 'M513 407 Q525 397 540 396 M555 418 Q565 421 573 418 M595 405 Q606 404 615 410 M599 458 Q610 462 616 455 M633 463 Q643 457 656 461 M673 462 Q681 456 691 458',
  beads: [
    { x: 609, y: 435, rx: 6, ry: 3.2, color: '#619eb9' },
    { x: 561, y: 446, rx: 5, ry: 3.6, color: '#803e78' },
    { x: 550, y: 452, rx: 3.7, ry: 2.5, color: '#8f5388' },
    { x: 542, y: 458, rx: 2.2, ry: 1.8, color: '#a46691' },
    { x: 525, y: 469, rx: 2.8, ry: 2.1, color: '#a46691' },
    { x: 719, y: 465, rx: 5.6, ry: 3.7, color: '#588da9' },
  ],
  edgeWidth: 1.3,
  tideWidth: 1.7,
}

function drawWatercolor(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  ctx.globalAlpha = .79
  ctx.fillStyle = reliefFill(ctx, SPILL.left, { albedo: '#92558f', finish: 'skin' }, night)
  ctx.fill(new Path2D(SPILL.leftShape))
  ctx.fillStyle = reliefFill(ctx, SPILL.right, { albedo: '#528cb1', finish: 'skin' }, night)
  ctx.fill(new Path2D(SPILL.rightShape))
  for (const bead of SPILL.beads) fillArtEllipse(ctx, bead, flatArtColor(bead.color, night))
  ctx.globalAlpha = 1
  ctx.strokeStyle = 'rgba(248,227,231,.46)'
  ctx.lineWidth = SPILL.edgeWidth
  ctx.stroke(new Path2D(SPILL.wetEdge))
  ctx.strokeStyle = 'rgba(53,32,88,.34)'
  ctx.lineWidth = SPILL.tideWidth
  ctx.stroke(new Path2D(SPILL.pigment))
  ctx.restore()
}

const POTS = [
  { x: 639, y: 344, pigment: '#d45c5e', sheen: '#e88681', side: '#b8736d' },
  { x: 692, y: 371, pigment: '#5a95bc', sheen: '#96beca', side: '#6d829e' },
  { x: 638, y: 398, pigment: '#8e5297', sheen: '#bd8ec3', side: '#9c7b9d' },
]

const POT = {
  shadow: { x: 8, y: 12, rx: 33, ry: 29, opacity: .56 },
  base: { x: 1, y: 5, rx: 24, ry: 23 },
  rim: { x: 0, y: -1, rx: 24, ry: 22 },
  basin: { x: 0, y: -1, rx: 19, ry: 17 },
  water: { x: 0, y: 1, rx: 16.6, ry: 14.7 },
  reflected: 'M-17 -5 Q-14 -14 -5 -16 M-11 -5 Q-9 -9 -3 -9 M1 1 Q-1 6 5 7 Q11 9 13 4 M15 11 l-2 3',
  shine: { width: 1.5, alpha: .62 },
}

function drawPot(ctx: CanvasRenderingContext2D, night: boolean, pot: typeof POTS[number]): void {
  const { shadow, base, rim, basin, water } = POT
  ctx.save()
  ctx.translate(pot.x, pot.y)
  softArtShadow(ctx, shadow, night, shadow.opacity)
  fillArtEllipse(ctx, base, flatArtColor(pot.side, night))
  fillArtEllipse(ctx, rim, reliefFill(ctx, rim, { albedo: '#f1dfc3', finish: 'matte' }, night))
  fillArtEllipse(ctx, basin, flatArtColor('#7b656f', night))
  fillArtEllipse(ctx, water, reliefFill(ctx, water, { albedo: pot.pigment, finish: 'skin' }, night))
  ctx.lineWidth = POT.shine.width
  ctx.globalAlpha = POT.shine.alpha
  ctx.strokeStyle = flatArtColor(pot.sheen, night)
  ctx.stroke(new Path2D(POT.reflected))
  ctx.restore()
}

const DESK_LAMP = { x: 390, y: 87, rx: 126, ry: 71, alpha: .25, feather: .42 }

function drawDeskLight(ctx: CanvasRenderingContext2D): void {
  const { x, y, rx, ry, alpha, feather } = DESK_LAMP
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(rx, ry)
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, 1)
  glow.addColorStop(0, `rgba(255,215,154,${alpha})`)
  glow.addColorStop(feather, 'rgba(255,216,161,.14)')
  glow.addColorStop(1, 'rgba(255,211,154,0)')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: 1, ry: 1 }, glow)
  ctx.restore()
}

export function drawWorktop(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.save()
  drawWorkSurface(ctx, night)
  for (const sheet of SHEETS) drawSheet(ctx, night, sheet)
  drawWatercolor(ctx, night)
  for (const pot of POTS) drawPot(ctx, night, pot)
  for (const pencil of PENCILS) drawPencil(ctx, night, pencil)
  if (night) drawDeskLight(ctx)
  ctx.restore()
}
