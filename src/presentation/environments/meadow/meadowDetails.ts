import { TAU } from '@/domain/config'
import { fillArtEllipse, flatArtColor } from '../zoneArtMaterials'
import { fillArtPolygon } from '../zoneArtGeometry'
import { meadowLight } from './planting'

type Context = CanvasRenderingContext2D
const HALF = .5
const TIMBER = {
  x: -32, y: -8, width: 64, height: 16, board: 2, bay: 16, edge: 1.3, sill: 4,
  post: 1.2, casement: 3.9, inset: .6, glow: 5.8, bar: .53, lintel: 5.4, cap: .78,
}

/** One repeating strip of board-and-batten siding. Keep the sills above
 * the stone foundation and the rafters under the lip of the roof. */
export function paintTimber(ctx: Context, barn: boolean, night: boolean, shade: boolean): void {
  const { x, y, width, height, board, bay, edge, post } = TIMBER
  ctx.fillStyle = flatArtColor(barn ? '#ab4c36' : '#e5c681', night)
  ctx.fillRect(x, y, width, height)
  for (let ix = x; ix < -x; ix += board) {
    ctx.fillStyle = '#33152265'
    ctx.fillRect(ix, y, TIMBER.inset, height)
    ctx.fillStyle = '#fff1a729'
    ctx.fillRect(ix + TIMBER.inset, y, TIMBER.bar, height)
  }
  for (let ix = x; ix < -x; ix += bay) {
    ctx.fillStyle = night ? '#13152b' : '#5e392c'
    ctx.fillRect(ix, y, post, height)
    casement(ctx, ix + bay * HALF, night)
  }
  ctx.fillStyle = '#261323aa'
  ctx.fillRect(x, y, width, edge + edge)
  ctx.fillStyle = night ? '#29394b' : '#71655a'
  ctx.fillRect(x, -y - edge, width, edge)
  if (shade) {
    ctx.fillStyle = night ? '#0b193039' : '#21192f55'
    ctx.fillRect(x, y, width, height)
  }
}

function casement(ctx: Context, x: number, night: boolean): void {
  const { sill, glow, bar, lintel, cap, casement: size, inset } = TIMBER
  const wood = night ? '#472c31' : '#654034'
  ctx.fillStyle = wood
  ctx.fillRect(x - size, -sill, size + size, sill + sill)
  const pane = size - inset
  ctx.fillStyle = night ? '#ffb143' : '#426774'
  ctx.fillRect(x - pane, -pane, pane + pane, pane + pane)
  ctx.fillStyle = night ? '#fff0ab' : '#93c8ca'
  ctx.fillRect(x - pane, -pane, pane + pane, pane)
  ctx.fillStyle = wood
  ctx.fillRect(x - bar, -sill, bar + bar, sill + sill)
  ctx.fillRect(x - size, 0, size + size, bar)
  ctx.fillStyle = night ? '#cb915d' : '#ffedbf'
  ctx.fillRect(x - lintel, sill, lintel + lintel, cap)
  if (night) meadowLight(ctx, x, 0, glow, true)
}

const MILL = {
  arms: 4, spoke: .92, start: 4, end: 17, spar: 18, width: 4.3, lip: .7, rib: .39, pitch: 2.6,
  socket: 3.6, bevel: 2.8, pin: 1.32, glint: .43, shadow: .82, halo: 5,
  cloth: [{ x: 4, y: .2 }, { x: 16, y: .2 }, { x: 17, y: 4.3 }, { x: 6, y: 3.1 }],
  stripe: [{ x: 13, y: 0 }, { x: 16, y: 0 }, { x: 17, y: 4.3 }, { x: 14, y: 4 }],
}
function sail(ctx: Context, night: boolean): void {
  const { start, end, spar, width, lip, rib, pitch, spoke, cloth, stripe } = MILL
  ctx.fillStyle = night ? '#171628' : '#713625'
  ctx.fillRect(0, -spoke, spar, spoke + spoke)
  fillArtPolygon(ctx, cloth, night ? '#b9d0d6' : '#fff1c9')
  fillArtPolygon(ctx, stripe, night ? '#bb4b45' : '#e34529')
  ctx.fillStyle = night ? '#543a455e' : '#af784a7c'
  for (let x = start + pitch; x < end; x += pitch) ctx.fillRect(x, 0, rib, width - lip)
  ctx.fillStyle = night ? '#967259' : '#e8ad5a'
  ctx.fillRect(0, -lip, spar, lip)
}

export function drawMill(ctx: Context, night: boolean): void {
  const { arms, socket, bevel, pin, glint, shadow, halo } = MILL
  ctx.shadowColor = '#160d2396'
  ctx.shadowOffsetY = shadow
  for (let n = 0; n < arms; n++) {
    sail(ctx, night)
    ctx.rotate(TAU / arms)
  }
  ctx.shadowColor = 'transparent'
  fillArtEllipse(ctx, { x: 0, y: 0, rx: socket, ry: socket }, '#3c2426')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: bevel, ry: bevel }, night ? '#dd9042' : '#ffcf79')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: pin, ry: pin }, night ? '#ffedb0' : '#524032')
  fillArtEllipse(ctx, { x: -glint, y: -glint, rx: glint, ry: glint }, '#fff7ca')
  if (night) meadowLight(ctx, 0, 0, halo, true)
}

const WING = {
  stroke: .46, body: 1.5, length: 5, head: 1.6,
  shapes: [{ x: 1, y: -2 }, { x: 5, y: -5 }, { x: 12, y: -6 }, { x: 10, y: -3 }, { x: 6, y: 1 }, { x: 1, y: 2 }],
  edge: [{ x: 9, y: -5 }, { x: 12, y: -6 }, { x: 10, y: -3 }, { x: 7, y: 0 }],
  narrow: .61, broad: .93, flick: .3, glow: 10,
}
const FLAP = [{ size: 1 }, { size: .72 }, { size: .33 }, { size: .79 }]

function insectWing(ctx: Context, night: boolean): void {
  const { length, broad, flick } = WING
  for (const offset of [-1, 1]) {
    ctx.save()
    ctx.rotate(offset * flick)
    fillArtEllipse(ctx, { x: length, y: offset, rx: length, ry: broad }, night ? '#95f5ffce' : '#d6fffcde')
    ctx.restore()
  }
}

function feather(ctx: Context, night: boolean): void {
  const { shapes, edge, length, stroke, body } = WING
  fillArtPolygon(ctx, shapes, night ? '#b4c8df' : '#a64a21')
  fillArtPolygon(ctx, edge, night ? '#415779' : '#43272a')
  ctx.fillStyle = night ? '#cde4eb' : '#ffd693'
  ctx.fillRect(body, -1, length, stroke)
}

/** Ochre kestrels over the scree, translucent blue damselflies over water. */
export function drawFlier(ctx: Context, water: boolean, night: boolean, pose: number): void {
  const { body, length, head, narrow, glow } = WING
  if (night) meadowLight(ctx, 0, 0, glow, !water)
  for (const side of [-1, 1]) {
    ctx.save()
    ctx.scale(side * (FLAP[pose]?.size ?? 1), 1)
    if (water) insectWing(ctx, night)
    else feather(ctx, night)
    ctx.restore()
  }
  fillArtEllipse(ctx, { x: 0, y: 0, rx: water ? narrow : body, ry: length }, water ? '#075998' : '#342032')
  fillArtEllipse(ctx, { x: 0, y: -length, rx: head, ry: head }, water ? '#66fff1' : '#f1c890')
}

const GLOW = { core: 1.34, halo: 9, wing: 2.4, leaf: .89 }
export function drawFirefly(ctx: Context): void {
  const { halo, core, wing, leaf } = GLOW
  meadowLight(ctx, 0, 0, halo, false)
  for (const x of [-wing, wing]) fillArtEllipse(ctx, { x, y: -1, rx: leaf, ry: core }, '#daf9cd8f')
  fillArtEllipse(ctx, { x: 0, y: 0, rx: core, ry: core }, '#feffc4')
}

const FLUE = {
  half: 3, rim: .84, light: 1.5, span: 5, rise: 20, spread: 11, puffs: 5,
  haze: .42, width: 5.5, depth: .8, curl: 1.5, layers: 2, accent: .55,
}
export const SMOKE_POSES = 8

/** A brick cap stays on the ridge. The last curl dissolves as the first
 * one emerges, so the loop has no visible seam. */
export function drawChimney(ctx: Context, pose: number, night: boolean): void {
  const { half, rim, light, span, rise, spread, puffs, haze, width, depth, curl, layers, accent } = FLUE
  ctx.fillStyle = '#140e2488'
  ctx.fillRect(-half + light, -half + light, half + half, half + half)
  ctx.fillStyle = night ? '#903e26' : '#9d442c'
  ctx.fillRect(-half, -half, half + half, half + half)
  ctx.fillStyle = night ? '#f9a558' : '#ffe69e'
  ctx.fillRect(-half, -half, half + half, rim)
  ctx.fillRect(-half, -half, rim, span)
  ctx.fillStyle = '#2d1b2a'
  ctx.fillRect(-light, -light, half, half)
  for (let i = 0; i < puffs; i++) {
    const t = (i + pose / SMOKE_POSES) / puffs
    const x = spread * t + curl * Math.sin(t * TAU)
    const y = -rise * t
    const r = light + width * t
    const tint = ctx.createRadialGradient(x, y, 0, x, y, r)
    tint.addColorStop(0, night ? '#c9dffd' : '#fff7ed')
    tint.addColorStop(accent, night ? '#afceeab0' : '#ebe2d9be')
    tint.addColorStop(1, '#dbdeeb00')
    ctx.globalAlpha = haze * (1 - t) * Math.min(1, t * puffs * layers)
    fillArtEllipse(ctx, { x, y, rx: r, ry: r * depth }, tint)
  }
}
