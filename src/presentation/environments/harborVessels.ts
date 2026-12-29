import { fillArtEllipse, flatArtColor, reliefFill } from './zoneArtMaterials'

const HULL_RELIEF = { x: 0, y: 0, rx: 10, ry: 28 }
const HULL_EDGE = .65
const WATER_BREAK_WIDTH = .55
const WATER_BREAKS = `M -11.7 -14 Q -13 -9 -12.4 -4 M -11.8 8 Q -12.5 12 -11.4 16
  M 11 -19 Q 12.9 -14 12.6 -11 M 11.8 14 Q 12.3 19 10.2 22 M -4.4 26 Q 0 27 4.3 26`
const NAV_LIGHT = { x: 7.2, glow: { rx: 2, ry: 1.7 }, core: { rx: .88, ry: .74 } }

// Both plans fit the same 20 by 56 local berth as the yachts. The deck stays
// beneath the ends of the shared mooring lines on the inboard quarter.
const TUG = {
  hull: `M 0 -27 Q -5.7 -26 -8 -18 Q -9.7 -12 -9.6 -4 L -9.4 16
    Q -9.1 22.6 -6.6 24 Q 0 26.3 6.6 24 Q 9.1 22.6 9.4 16 L 9.6 -4
    Q 9.7 -12 8 -18 Q 5.7 -26 0 -27 Z`,
  deck: `M 0 -24 Q -7 -19 -7.6 -9 L -7.5 16 Q -7.2 21 -5.6 22.4
    Q 0 24.1 5.6 22.4 Q 7.2 21 7.5 16 L 7.6 -9 Q 7 -19 0 -24 Z`,
  paint: { hull: '#aa5240', deck: '#715d52' },
  cabin: `M -6.1 -8 Q -5.3 -12.2 0 -13 Q 5.3 -12.2 6.1 -8 L 6.1 5 -6.1 5 Z`,
  bridge: { x: 0, y: -6, rx: 6, ry: 7 },
  roof: { x: -4.7, y: -7.1, width: 9.4, height: 9.8 },
  vents: [{ x: -4, y: -5.9, width: 3.7, height: 1.4 }, { x: -4, y: -3.4, width: 3.7, height: .8 }],
  stack: { x: 2.7, y: .3, rx: 1.5, ry: 1.2 },
  radar: { x: -3.9, y: -9.6, width: 7.8, height: .8 },
  tire: { x: 8.6, stations: [{ y: -13.5 }, { y: -3 }, { y: 8.5 }, { y: 17 }], rx: 1.4, ry: 2.45, hub: { rx: .57, ry: 1.18 } },
  navY: -7.6,
  ring: { x: -4, y: 9.2, rx: 1.30, ry: 1.30 },
  ringHole: { x: -4, y: 9.2, rx: .59, ry: .59 },
  winchBed: { x: -5.1, y: 13, width: 10.2, height: 5.6 },
  winchRoller: { x: -2.8, y: 14, width: 5.6, height: 3.2 },
  winchHighlight: { x: -2.8, y: 14, width: 5.6, height: .8 },
  bollards: [{ x: -2, y: -21.2, width: 4, height: 1.25 }, { x: -3, y: 21, width: 6, height: 1.25 }],
}

const LIGHTER = {
  hull: `M -6.4 -26 L 6.4 -26 9.7 -20 9.7 21 7.4 25 -7.4 25 -9.7 21 -9.7 -20 Z`,
  deck: `M -5.5 -23.1 L 5.5 -23.1 7.6 -18.1 7.6 20.2 6.5 22.6 -6.5 22.6 -7.6 20.2 -7.6 -18.1 Z`,
  paint: { hull: '#556c66', deck: '#514c42' },
  navY: -21.1,
  hatch: { x: -2.7, y: 20.2, width: 5.4, height: 2.1 },
  bollards: [{ x: -2.8, y: -22, width: 5.6, height: 1.2 }, { x: -2.2, y: -19.6, width: 4.4, height: 1.05 }],
  containers: [
    { x: -6, y: -17, width: 12, height: 10.6, color: '#569d91' },
    { x: -5.6, y: -5.1, width: 11.5, height: 10.9, color: '#bd8a4b' },
    { x: -6.2, y: 7.2, width: 11.0, height: 11.1, color: '#ab6551' },
  ],
}

const CONTAINER_EDGE = { ribStep: 1.65, thickness: .55, inset: .65, firstRib: 1.9, seam: 1.1, shadow: .85 }

interface PlanRect { readonly x: number; readonly y: number; readonly width: number; readonly height: number }
interface HullPlan { readonly hull: string; readonly deck: string; readonly paint: { readonly hull: string; readonly deck: string } }

function fillRect(ctx: CanvasRenderingContext2D, { x, y, width, height }: PlanRect): void {
  ctx.fillRect(x, y, width, height)
}

function paintHull(ctx: CanvasRenderingContext2D, plan: HullPlan, night: boolean): void {
  ctx.strokeStyle = night ? 'rgba(127,182,198,.29)' : 'rgba(199,230,220,.51)'
  ctx.lineWidth = WATER_BREAK_WIDTH
  ctx.stroke(new Path2D(WATER_BREAKS))
  const outline = new Path2D(plan.hull)
  ctx.fillStyle = reliefFill(ctx, HULL_RELIEF, { albedo: plan.paint.hull, finish: 'matte' }, night)
  ctx.fill(outline)
  ctx.lineWidth = HULL_EDGE
  ctx.strokeStyle = flatArtColor('#343737', night)
  ctx.stroke(outline)
  ctx.fillStyle = flatArtColor(plan.paint.deck, night)
  ctx.fill(new Path2D(plan.deck))
}

function paintNavLights(ctx: CanvasRenderingContext2D, y: number): void {
  const { x, glow, core } = NAV_LIGHT
  fillArtEllipse(ctx, { x: -x, y, ...glow }, 'rgba(237,62,54,.22)')
  fillArtEllipse(ctx, { x, y, ...glow }, 'rgba(89,220,151,.22)')
  fillArtEllipse(ctx, { x: -x, y, ...core }, '#ef7d6c')
  fillArtEllipse(ctx, { x, y, ...core }, '#84daa8')
}

function paintTugFenders(ctx: CanvasRenderingContext2D, night: boolean): void {
  const { x, stations, rx, ry, hub } = TUG.tire
  const rubber = flatArtColor('#323538', night)
  const rim = flatArtColor('#555458', night)
  for (const side of [-x, x]) {
    for (const { y } of stations) {
      fillArtEllipse(ctx, { x: side, y, rx, ry }, rubber)
      fillArtEllipse(ctx, { x: side, y, ...hub }, rim)
    }
  }
}

function paintWheelhouse(ctx: CanvasRenderingContext2D, night: boolean): void {
  ctx.fillStyle = reliefFill(ctx, TUG.bridge, { albedo: '#5e8190', finish: 'matte' }, night)
  ctx.fill(new Path2D(TUG.cabin))
  ctx.fillStyle = reliefFill(ctx, TUG.bridge, { albedo: '#e9e1c9', finish: 'matte' }, night)
  fillRect(ctx, TUG.roof)
  fillRect(ctx, TUG.radar)
  ctx.fillStyle = flatArtColor('#5d6865', night)
  for (const vent of TUG.vents) fillRect(ctx, vent)
  fillArtEllipse(ctx, TUG.stack, flatArtColor('#343539', night))
}

export function paintHarborTug(ctx: CanvasRenderingContext2D, night: boolean): void {
  paintHull(ctx, TUG, night)
  paintTugFenders(ctx, night)
  paintWheelhouse(ctx, night)
  fillArtEllipse(ctx, TUG.ring, flatArtColor('#e0ad78', night))
  fillArtEllipse(ctx, TUG.ringHole, flatArtColor(TUG.paint.deck, night))
  ctx.fillStyle = flatArtColor('#423f3c', night)
  fillRect(ctx, TUG.winchBed)
  for (const bollard of TUG.bollards) fillRect(ctx, bollard)
  ctx.fillStyle = flatArtColor('#ad8551', night)
  fillRect(ctx, TUG.winchRoller)
  ctx.fillStyle = flatArtColor('#e4bd7c', night)
  fillRect(ctx, TUG.winchHighlight)
  if (night) paintNavLights(ctx, TUG.navY)
}

function paintContainer(ctx: CanvasRenderingContext2D, box: PlanRect & { readonly color: string }, night: boolean): void {
  const { x, y, width, height, color } = box
  const { ribStep, thickness, inset, firstRib, seam, shadow } = CONTAINER_EDGE
  const left = x + inset
  const ridgedWidth = width - inset - inset
  ctx.fillStyle = flatArtColor('#393734', night)
  ctx.fillRect(x + shadow, y + shadow, width, height)
  ctx.fillStyle = flatArtColor(color, night)
  fillRect(ctx, box)
  ctx.fillStyle = 'rgba(28,28,33,.36)'
  for (let rib = y + firstRib; rib < y + height - seam; rib += ribStep) ctx.fillRect(left, rib, ridgedWidth, thickness)
  ctx.fillRect(x + width - inset, y, inset, height)
  ctx.fillRect(x, y + height - seam, width, seam)
  ctx.fillStyle = 'rgba(241,217,173,.45)'
  ctx.fillRect(x, y, width, thickness)
  ctx.fillRect(x, y, thickness, height)
}

export function paintHarborLighter(ctx: CanvasRenderingContext2D, night: boolean): void {
  paintHull(ctx, LIGHTER, night)
  ctx.fillStyle = flatArtColor('#949485', night)
  fillRect(ctx, LIGHTER.hatch)
  ctx.fillStyle = flatArtColor('#35393a', night)
  for (const bollard of LIGHTER.bollards) fillRect(ctx, bollard)
  for (const container of LIGHTER.containers) paintContainer(ctx, container, night)
  if (night) paintNavLights(ctx, LIGHTER.navY)
}
