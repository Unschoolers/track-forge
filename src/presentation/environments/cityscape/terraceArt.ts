import { TAU } from '@/domain/config'
import { bankShadow, disc, enamel, halo, ink, shape, TERRACE_SHEET, type TerraceBrush } from '../terraceBrush'

export const CITY_FRAMES = { vent: 0, fan: 1, amber: 2, flare: 3, blue: 4, glow: 5, drone: 6 }
const WALL = {
  cap: 6, shoulder: 14, base: 32, panel: 40, joint: .72, wire: .53, led: 1.25,
  beam: 2.3, line: .38, recess: 16, foot: 30,
}
const FAN = { radius: 14.8, inset: 13.4, axle: 3, hub: 2, pitch: 9, sheen: .6, shade: 20 }
const BEACON = { rim: 10, lens: 7.8, core: 4.3, halo: 21, seam: .8 }
const DRONE = { arm: 4, tip: 4.4, socket: 3.2, wire: .75, lamp: 11, shadow: 21, offset: 4 }

function plaza({ ctx, night }: TerraceBrush): void {
  const concrete = enamel(ctx, WALL.shoulder, WALL.base,
    ...night ? ['#233349', '#536273', '#2b3843', '#131c30'] : ['#675f59', '#b5b2a5', '#89867f', '#4b4b50'])
  shape(ctx, 'M0 14H40V32H0Z', concrete)
  ink(ctx, 'M2 14V31M2 24H40M23 24V31M8 17l4 1 2 3 5 2', '#0b1b2790', WALL.joint)
  ink(ctx, 'M3 16V23H40M24 25V30', '#fff7d785', WALL.wire)
  shape(ctx, 'M5 17h12v5H5zM27 17h11v5H27z', '#243441')
  ink(ctx, 'M6 18h10m-10 2h10m12-2h9m-9 2h9', night ? '#ffa457' : '#71838a', WALL.wire)
  shape(ctx, 'M15 13H25L24 31H14Z', '#22233299')
  shape(ctx, 'M17 13H23V31H16Z', night ? '#65788c' : '#ccc9b4')
  ink(ctx, 'M18 16L17 30', '#fffce29c', WALL.wire)
  ink(ctx, 'M0 29H40', night ? '#ffae53' : '#db7b29', WALL.led)
}

function skyway({ ctx, night, random }: TerraceBrush): void {
  shape(ctx, 'M0 13H40V32H0Z', '#102033')
  const glass = enamel(ctx, WALL.recess, WALL.foot, night ? '#217598' : '#357e92', '#17283e', night ? '#124163' : '#6794a8')
  shape(ctx, 'M0 16H40V29H0Z', glass)
  shape(ctx, 'M4 16h11L7 28H0ZM23 16h5l-7 12h-5Z', '#b6fcff3b')
  ink(ctx, 'M0 16H40M0 29H40M0 23H40', '#131827', WALL.beam)
  ink(ctx, 'M0 15H40M0 29H40', night ? '#61eeff' : '#99e5e7', WALL.led)
  ink(ctx, 'M3 16V29M12 16V29M21 16V29M30 16V29', '#111e2d', WALL.joint)
  ink(ctx, 'M2 17L13 29L22 17L31 29L40 17', night ? '#80adc7' : '#c8d1d2', WALL.led)
  if (night) ink(ctx, 'M13 20h7M31 26h7', random() > WALL.wire ? '#ffe18b' : '#6adafc', WALL.led)
}

export function cityStrip(brush: TerraceBrush, upper: boolean): void {
  const { ctx, night } = brush
  bankShadow(ctx)
  const cap = night ? ['#91a5b7', '#344455', '#18273d'] : ['#fff6d2', '#a7a69e', '#5e6370']
  const deck = enamel(ctx, WALL.cap, WALL.shoulder, ...cap)
  const stripe = upper ? '#69e9ff' : '#ffb544'
  for (let x = 0; x < TERRACE_SHEET.period; x += WALL.panel) {
    ctx.save()
    ctx.translate(x, 0)
    if (upper) skyway(brush)
    else plaza(brush)
    shape(ctx, 'M0 5H40V15H0Z', deck)
    ink(ctx, 'M0 7H40M0 12H40M1 5V14', '#0a192afb', WALL.joint)
    ink(ctx, 'M0 5H40M0 13H40', night ? stripe : '#fffbdb8c', WALL.wire)
    shape(ctx, 'M3 8H15V12H3Z', '#182331')
    shape(ctx, 'M3 11l3-3h3l-3 3Zm5 0 3-3h3l-3 3Z', stripe)
    ink(ctx, 'M20 9h13m-13 2h13', '#0e273d', WALL.wire)
    ink(ctx, 'M18 10h1m17 0h1M5 26h1m30 0h1', '#fffbc8', WALL.led)
    ctx.restore()
  }
}

function ventilation({ ctx, night }: TerraceBrush): void {
  halo(ctx, '#060913', FAN.shade)
  shape(ctx, 'M-17-14l3-3h28l3 3v28l-3 3h-28l-3-3Z', '#101622')
  shape(ctx, 'M-16-13l3-3H13l3 3V13l-3 3H-13l-3-3Z', night ? '#495670' : '#aab1ad')
  disc(ctx, FAN.radius, night ? '#7bbeca' : '#dfdac5')
  disc(ctx, FAN.inset, '#0c1420')
  ink(ctx, 'M-13-13h1m24 0h1m0 26h-1m-24 0h-1', '#102536')
}

function impeller({ ctx, night }: TerraceBrush): void {
  for (let i = 0; i < FAN.pitch; i++) {
    ctx.rotate(TAU / FAN.pitch)
    shape(ctx, 'M-2-2Q-5-6-2-12Q1-14 4-11L1-2Z', night ? '#547f90' : '#7e939a')
    ink(ctx, 'M-2-2Q-5-6-2-12L3-12', night ? '#ace6e9' : '#efeee1', FAN.sheen)
  }
  disc(ctx, FAN.axle, '#0b1221')
  disc(ctx, FAN.hub, '#ffb42e')
}

function stud({ ctx, night }: TerraceBrush, blue: boolean): void {
  disc(ctx, BEACON.rim, '#171f29')
  disc(ctx, BEACON.lens, blue ? '#22a5d8' : '#ed681b')
  disc(ctx, BEACON.core, night ? '#fffdea' : '#fff6c7')
  ink(ctx, 'M-6-6L-2-8H3', '#ffffffcb', BEACON.seam)
}

function drone({ ctx, night }: TerraceBrush): void {
  ctx.save()
  ctx.translate(DRONE.offset, DRONE.offset)
  halo(ctx, '#090f1b', DRONE.shadow - DRONE.offset)
  ctx.restore()
  for (let i = 0; i < DRONE.arm; i++) {
    ctx.rotate(TAU / DRONE.arm)
    shape(ctx, 'M-3-4L9-14L14-9L4 3Z', '#172533')
    ctx.save()
    ctx.translate(DRONE.lamp, -DRONE.lamp)
    disc(ctx, DRONE.tip, '#96a6b6')
    disc(ctx, DRONE.socket, '#172033')
    ctx.restore()
  }
  shape(ctx, 'M-8-5L-4-11H4L8-5L6 9L0 13L-6 9Z', night ? '#759ca6' : '#ffbd3f')
  shape(ctx, 'M-6-4L-3-8H3L6-4L4 3H-4Z', '#172a41')
  ink(ctx, 'M-6-4L-3-8H3L6-4M-4 6H4M-3 8H3', '#aeffff', DRONE.wire)
  if (night) halo(ctx, '#5bffff', DRONE.lamp)
}

export function cityDetail(brush: TerraceBrush, frame: number): void {
  switch (frame) {
    case CITY_FRAMES.vent:
      ventilation(brush)
      break
    case CITY_FRAMES.fan:
      impeller(brush)
      break
    case CITY_FRAMES.amber:
    case CITY_FRAMES.blue:
      stud(brush, frame === CITY_FRAMES.blue)
      break
    case CITY_FRAMES.drone:
      drone(brush)
      break
    default: halo(brush.ctx, frame === CITY_FRAMES.flare ? '#ff882c' : '#44ffff', BEACON.halo)
  }
}
