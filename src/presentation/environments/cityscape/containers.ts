import { raisedCutout } from '../raisedCutout'

type Context = CanvasRenderingContext2D
const ENAMEL = {
  vermilion: { day: '#bc452d', night: '#773632' },
  reef: { day: '#217c82', night: '#225065' },
  saffron: { day: '#eda634', night: '#a36530' },
  frost: { day: '#e0d9be', night: '#8c908f' },
  cobalt: { day: '#356395', night: '#294768' },
}
type Finish = keyof typeof ENAMEL
interface Container {
  x: number; y: number; width: number; height: number; finish: Finish
}

// Front to back within each bay. The short boxes rest across two adjacent
// long ones. Leave the yard tractor's lane and the loader forks uncovered.
const STACKS: Partial<Record<number, Container[]>> = {
  0: [
    { x: 21, y: 39, width: 29, height: 104, finish: 'frost' },
    { x: 50, y: 39, width: 29, height: 104, finish: 'reef' },
    { x: 14, y: 63, width: 57, height: 27, finish: 'vermilion' },
    { x: 14, y: 92, width: 57, height: 27, finish: 'saffron' },
    { x: 128, y: 60, width: 29, height: 84, finish: 'cobalt' },
  ],
  2: [
    { x: 26, y: 20, width: 101, height: 30, finish: 'vermilion' },
    { x: 21, y: 117, width: 60, height: 28, finish: 'saffron' },
    { x: 112, y: 117, width: 60, height: 28, finish: 'reef' },
  ],
  11: [
    { x: 21, y: 15, width: 91, height: 35, finish: 'saffron' },
    { x: 21, y: 51, width: 91, height: 35, finish: 'cobalt' },
    { x: 35, y: 11, width: 32, height: 70, finish: 'reef' },
    { x: 70, y: 11, width: 32, height: 70, finish: 'frost' },
    { x: 119, y: 38, width: 35, height: 97, finish: 'vermilion' },
    { x: 24, y: 108, width: 78, height: 35, finish: 'reef' },
  ],
}

const HALF = .5
const QUARTER_TURN = Math.PI * HALF
const RIB = { pitch: .17, inset: .16, lip: .045, seal: .08, rail: .1, casting: .12 }
const LIFT = 15
const WEAR = { scale: 13, high: .75, low: .26, scratch: .19 }

/** All dimensions relative to the narrow end of the box, including the
 * twist locks, chipped edges and white manifest label on the left door. */
function enamel(ctx: Context, length: number, paint: string): void {
  const { pitch, inset, lip, seal, rail, casting } = RIB
  ctx.fillStyle = paint
  ctx.fillRect(seal, seal, length - seal - seal, 1 - seal - seal)
  ctx.fillStyle = '#ffe8ba93'
  ctx.fillRect(seal, seal, length - seal - seal, lip)
  ctx.fillStyle = '#22171455'
  ctx.fillRect(seal, 1 - inset, length - seal - seal, rail)
  for (let x = inset + rail; x < length - inset; x += pitch) {
    ctx.fillStyle = '#19181c58'
    ctx.fillRect(x, inset, seal, 1 - inset - inset)
    ctx.fillStyle = '#fff2cf62'
    ctx.fillRect(x, inset, lip, 1 - inset - inset)
    const fleck = Math.sin(x * WEAR.scale)
    ctx.fillStyle = fleck > 0 ? '#ffe5b759' : '#58241180'
    ctx.fillRect(x, WEAR.low + Math.abs(fleck) * WEAR.low, lip, WEAR.scratch)
    ctx.fillStyle = '#54221259'
    ctx.fillRect(x, WEAR.high, pitch, WEAR.scratch * Math.abs(fleck))
  }
  ctx.fillStyle = '#f2e2bc'
  ctx.fillRect(inset, inset + lip, pitch + rail, casting)
  for (const x of [lip, length - lip - casting]) {
    for (const y of [lip, 1 - lip - casting]) ctx.fillRect(x, y, casting, casting)
  }
}

export function drawContainer(ctx: Context, box: Container, night: boolean, stacked: boolean): void {
  const { width, height, x, y, finish } = box
  const upright = height > width
  const breadth = Math.min(width, height)
  ctx.fillStyle = night ? '#091424' : '#352922'
  const body = () => ctx.fillRect(x, y, width, height)
  if (stacked) raisedCutout(ctx, LIFT, night, body)
  else body()
  ctx.save()
  ctx.translate(upright ? x + width : x, y)
  if (upright) ctx.rotate(QUARTER_TURN)
  ctx.scale(breadth, breadth)
  enamel(ctx, Math.max(width, height) / breadth, night ? ENAMEL[finish].night : ENAMEL[finish].day)
  ctx.restore()
}

export function drawCargoStacks(ctx: Context, cell: number, night: boolean): void {
  for (const box of STACKS[cell] ?? []) drawContainer(ctx, box, night, true)
}
