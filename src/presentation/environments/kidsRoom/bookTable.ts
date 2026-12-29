import { createGroundTileRandom, GROUND_TILE_SIZE } from '../groundTexture'
import type { KidsRoomHillSwatches } from '../hillMaterialProfiles'

type MakeCanvas = (size: number) => { canvas: HTMLCanvasElement; context: CanvasRenderingContext2D }

const PAPER = {
  upper: '#f2e9d4', edge: '#d9c9ad',
  line: 'rgba(87,140,199,0.30)', firstLine: 10, lineSpacing: 16,
  margin: 'rgba(200,99,106,0.42)', marginX: 35, marginWidth: 1.5,
  toothSeed: 307, flecks: 1800, fiberLength: 2, fiberThickness: .6,
  fiberColors: ['rgba(113,93,69,0.10)', 'rgba(255,255,245,0.24)'],
}
const CRAYON = {
  trail: 'M 155 108 C 175 116 191 104 182 91 C 171 76 143 90 156 103 C 167 111 190 79 198 64',
  star: 'M 205 41 L 209 48 L 218 49 L 212 55 L 213 63 L 204 59 L 197 62 L 198 54 L 193 47 L 201 48 Z',
  hatching: 'M 200 54 L 207 51 M 201 57 L 209 54 M 206 57 L 210 56',
  dash: [2.8, 3.8], trailColor: 'rgba(123,101,157,0.61)', trailWidth: 1.65,
  starColor: 'rgba(202,128,57,0.85)', starWidth: 2.4,
  rubColor: 'rgba(229,168,73,0.53)', rubWidth: 1.6,
}
const WALNUT = { surface: '#96898f', rim: '#baa696' }
const QUARTER_TURN = Math.PI / 2

function paperTooth(context: CanvasRenderingContext2D): void {
  const random = createGroundTileRandom(0, PAPER.toothSeed)
  for (const color of PAPER.fiberColors) {
    context.fillStyle = color
    for (let i = 0; i < PAPER.flecks; i++) {
      context.fillRect(random() * GROUND_TILE_SIZE, random() * GROUND_TILE_SIZE,
        random() * PAPER.fiberLength, PAPER.fiberThickness)
    }
  }
}

function crayonDoodle(context: CanvasRenderingContext2D): void {
  context.save()
  context.lineCap = 'round'
  context.lineJoin = 'round'
  context.strokeStyle = CRAYON.trailColor
  context.lineWidth = CRAYON.trailWidth
  context.setLineDash(CRAYON.dash)
  context.stroke(new Path2D(CRAYON.trail))
  context.setLineDash([])
  context.strokeStyle = CRAYON.starColor
  context.lineWidth = CRAYON.starWidth
  context.stroke(new Path2D(CRAYON.star))
  context.strokeStyle = CRAYON.rubColor
  context.lineWidth = CRAYON.rubWidth
  context.stroke(new Path2D(CRAYON.hatching))
  context.restore()
}

function bakeNotebook(makeCanvas: MakeCanvas): Pick<KidsRoomHillSwatches<HTMLCanvasElement>, 'paper' | 'pages'> {
  const size = GROUND_TILE_SIZE
  const paper = makeCanvas(size)
  paper.context.fillStyle = PAPER.upper
  paper.context.fillRect(0, 0, size, size)
  paper.context.fillStyle = PAPER.line
  for (let y = PAPER.firstLine; y < size; y += PAPER.lineSpacing) paper.context.fillRect(0, y, size, 1)
  paper.context.fillStyle = PAPER.margin
  paper.context.fillRect(PAPER.marginX, 0, PAPER.marginWidth, size)
  crayonDoodle(paper.context)
  paperTooth(paper.context)
  const pages = makeCanvas(size)
  pages.context.fillStyle = PAPER.edge
  pages.context.fillRect(0, 0, size, size)
  paperTooth(pages.context)
  return { paper: paper.canvas, pages: pages.canvas }
}

function multiply(context: CanvasRenderingContext2D, color: string): void {
  context.globalCompositeOperation = 'multiply'
  context.fillStyle = color
  context.fillRect(0, 0, GROUND_TILE_SIZE, GROUND_TILE_SIZE)
  context.globalCompositeOperation = 'source-over'
}

export function bakeBookTableArt(makeCanvas: MakeCanvas, hardwood: CanvasImageSource): KidsRoomHillSwatches<HTMLCanvasElement> {
  const size = GROUND_TILE_SIZE
  const walnut = makeCanvas(size)
  walnut.context.save()
  walnut.context.translate(size, 0)
  walnut.context.rotate(QUARTER_TURN)
  walnut.context.imageSmoothingQuality = 'high'
  walnut.context.drawImage(hardwood, 0, 0, size, size)
  walnut.context.restore()
  multiply(walnut.context, WALNUT.surface)
  const rim = makeCanvas(size)
  rim.context.drawImage(walnut.canvas, 0, 0)
  multiply(rim.context, WALNUT.rim)
  return { ...bakeNotebook(makeCanvas), walnut: walnut.canvas, rim: rim.canvas }
}
