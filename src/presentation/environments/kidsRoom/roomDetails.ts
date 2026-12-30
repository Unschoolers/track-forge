import { fillArtEllipse, flatArtColor } from '../zoneArtMaterials'
import { glowStar } from './nightSky'

type Context = CanvasRenderingContext2D
const HALF = .5
const GLOW = { rim: .73, shine: .34, radius: 10 }
function path(ctx: Context, shape: string, color: string): void {
  ctx.fillStyle = color
  ctx.fill(new Path2D(shape))
}

function spot(ctx: Context, x: number, y: number, r: number, color: string): void {
  fillArtEllipse(ctx, { x, y, rx: r, ry: r }, color)
}

function halo(ctx: Context, r: number, light: string): void {
  const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, r)
  glow.addColorStop(0, light)
  glow.addColorStop(1, '#8bdafa00')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: r, ry: r }, glow)
}

// A scrap of midnight felt, with a separate eye layer so the ears and
// whiskers stay put when the toy blinks.
export function drawHider(ctx: Context, night: boolean): void {
  const fur = night ? '#28254a' : '#383054'
  const edge = night ? '#6b70aa' : '#8275ad'
  path(ctx, 'M-22 8Q-20 -9 0 -10Q22 -9 24 8Q20 22 0 22Q-18 22 -22 8Z', '#09082780')
  path(ctx, 'M-20 1Q-25 -24 -19 -22L-7 -14Q0 -17 7 -14L20 -22Q24 -21 20 1Z', edge)
  path(ctx, 'M-20 1Q-23 -22 -19 -20L-8 -12H8L20 -20L19 1Z', fur)
  path(ctx, 'M-18 -16L-11 -11L-17 -7ZM18 -16L11 -11L17 -7Z', '#c488a2')
  path(ctx, 'M-21 6L-24 2L-20 1Q-19 -14 -5 -14L-7 -17L0 -14L3 -19L5 -14Q19 -14 20 1L24 2L20 6L22 7Q14 18 0 17Q-15 17 -22 7Z', fur)
  path(ctx, 'M-12 -12Q-8 -15 -5 -14L-7 -17L0 -14L3 -19L5 -14L12 -12L4 -12L3 -15L1 -11Z', edge)
  path(ctx, 'M-9 9Q-10 4 0 6Q10 4 9 9Q7 14 0 11Q-7 14 -9 9Z', '#aca2c6')
  path(ctx, 'M-3 5Q0 4 3 5L0 8Z', '#ff9a9f')
  path(ctx, 'M-8 7L-26 5L-8 6ZM-8 9L-25 13L-8 8ZM8 7L26 5L8 6ZM8 9L25 13L8 8Z', '#fee2cf')
  path(ctx, 'M-20 15Q-20 9 -14 10Q-8 10 -9 16Q-18 19 -20 15ZM20 15Q20 9 14 10Q8 10 9 16Q18 19 20 15Z', edge)
  path(ctx, 'M-17 17V14L-16 17ZM-14 17V14L-13 17ZM14 17V14L13 17ZM17 17V14L16 17Z', '#34233f')
}

const GAZE = { aperture: 6.1, iris: 3.9, shift: 2.1, glint: 1.4, gap: 8.8, radius: 23 }
export function drawEyes(ctx: Context, pose: number): void {
  const { aperture, iris, shift, glint, gap, radius } = GAZE
  const glance = (pose - 1) * shift
  halo(ctx, radius, '#b4f97688')
  for (const x of [-gap, gap]) {
    spot(ctx, x, 0, aperture, '#f1ffa0')
    spot(ctx, x + glance, 0, iris, '#251038')
    spot(ctx, x + glance - glint, -glint, glint, '#ffffff')
  }
}

export function drawStar(ctx: Context): void {
  halo(ctx, GLOW.radius, '#a4eaffcc')
  glowStar(ctx, GLOW.radius * GLOW.shine, '#fffbcb')
}

const SUDS = { size: 18.9, bubbles: [{ x: 7, y: -12, r: 2 }, { x: 13, y: -3, r: 2.7 }, { x: 11, y: 4, r: 1.6 }, { x: -10, y: 10, r: 2.4 }] }
export function drawSpin(ctx: Context, night: boolean): void {
  spot(ctx, 0, 0, SUDS.size, night ? '#153559' : '#3385a6')
  path(ctx, 'M-17 2Q-12 -19 3 -16Q8 -15 10 -9Q-5 -16 -17 2ZM-14 8Q2 23 16 -7Q14 20 -8 15Z', '#b5f3febb')
  path(ctx, 'M-13 -3Q-9 -13 1 -8L8 -12L12 -7L6 -3Q0 8 -8 11L-13 7Q-6 4 -13 -3Z', flatArtColor('#ff9768', night))
  path(ctx, 'M-7 1Q0 -7 6 -1L10 -4L14 1Q10 14 -6 11L-1 6Z', night ? '#a899c7' : '#f9eda8')
  path(ctx, 'M-11 -2Q-5 7 -2 -7Q0 -3 0 0Q-4 9 -11 -2Z', '#ffffff85')
  for (const { x, y, r } of SUDS.bubbles) {
    spot(ctx, x, y, r, '#d0fcf4b5')
    spot(ctx, x - HALF, y - HALF, r * GLOW.shine, '#fff')
  }
}

export function drawSoap(ctx: Context): void {
  const { radius, rim } = GLOW
  const edge = ctx.createRadialGradient(0, 0, 0, 0, 0, radius)
  edge.addColorStop(0, '#9dd2f311')
  edge.addColorStop(rim, '#62dee34b')
  edge.addColorStop(1, '#effffecb')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: radius, ry: radius }, edge)
  path(ctx, 'M-8 1Q-7 -8 0 -8Q-4 -6 -5 -3Z', '#fff')
  path(ctx, 'M-4 7Q3 9 8 1Q6 9 -4 7Z', '#ffa8d9')
}

export function drawPencil(ctx: Context, pose: number): void {
  path(ctx, 'M-21 0L18 -1L24 2L18 4H-21Z', '#30154e60')
  path(ctx, 'M-22 -2H16L23 0L16 2H-22Z', '#a65223')
  path(ctx, 'M-22 -2H17V1H-22Z', pose ? '#fcad28' : '#ffcc39')
  path(ctx, 'M-18 -2H16V-1H-18Z', pose ? '#ffc745' : '#fff2a6')
  path(ctx, 'M-22 -2H-17V2H-22Z', '#fc757e')
  path(ctx, 'M-18 -2H-14V2H-18Z', '#9ab9bf')
  path(ctx, 'M-18 -2H-14V-1H-18Z', '#f8ffff')
  path(ctx, 'M16 -2L23 0L16 2Q14 1 16 -2Z', '#f3c38c')
  path(ctx, 'M20 -1L23 0L20 1Z', '#382f41')
}

export function drawDogEar(ctx: Context): void {
  path(ctx, 'M-6 -5L7 7H-7Z', '#874e4755')
  path(ctx, 'M-6 -6L6 6Q-7 5 -6 -6Z', '#b59681')
  path(ctx, 'M-6 -6L6 6Q-4 5 -6 -6Z', '#fffcdf')
}

export function drawGate(ctx: Context): void {
  path(ctx, 'M-2 -1H19L20 0L19 1H-2Z', '#fff1ce')
  path(ctx, 'M1 -1H4L3 1H0ZM7 -1H10L9 1H6ZM13 -1H16L15 1H12Z', '#e43731')
  spot(ctx, 0, 0, 1, '#362f46')
}

export function drawBeacon(ctx: Context, stop: number): void {
  halo(ctx, GLOW.radius, stop ? '#ff5237df' : '#51ffbdde')
  spot(ctx, 0, 0, GAZE.shift, stop ? '#ff664c' : '#77ffd2')
  spot(ctx, -HALF, -HALF, GLOW.rim, '#ffffca')
}

const PLANK = { bay: 10, left: -25, top: -5, w: 50, h: 10, rim: .7, pane: 6, glass: 4, inset: 2, stud: 1.1 }
export function drawWall(ctx: Context, color: string, night: boolean): void {
  const { left, top, w, h, bay, rim, pane, glass, inset, stud } = PLANK
  ctx.fillStyle = flatArtColor(color, night)
  ctx.fillRect(left, top, w, h)
  ctx.fillStyle = '#201a3680'
  ctx.fillRect(left, top, w, h)
  for (let x = left; x < -left; x += bay) {
    ctx.fillStyle = '#fff2b749'
    ctx.fillRect(x, top, rim, h)
    ctx.fillStyle = '#262039'
    ctx.fillRect(x + inset, -inset, pane, glass)
    ctx.fillStyle = night ? '#ffd266' : '#77aebb'
    ctx.fillRect(x + inset, -inset, pane, glass - rim)
    ctx.fillStyle = night ? '#fffad8' : '#d7efe9'
    ctx.fillRect(x + inset, -inset, pane, stud)
    ctx.fillStyle = '#433346'
    ctx.fillRect(x + bay * HALF, -inset, rim, glass)
  }
}
