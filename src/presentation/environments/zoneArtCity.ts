import { mixDistrictCell } from './districtPaint'
import type { CITY_DETAIL_ATLASES } from './districtSheet'
import { softArtShadow } from './zoneArtMaterials'

const HALF = .5
const BENCHES = { wood: 0, slats: 2 }
const SIZE = 94
const CONTACT = { x: 4, y: 6, rx: 50, ry: 50 }
const BENCH = { ...CONTACT, ry: 30 }
const ALPHA = .68
const STALL = { x: 0, y: 39, radius: 18, rim: .34 }

/** City Park seats and Race Festival canopies have separate sheets and recipes. */
export function drawCityDetail(ctx: CanvasRenderingContext2D, feature: keyof typeof CITY_DETAIL_ATLASES, variant: number, night: boolean, finish: number): void {
  const bench = feature === 'city-bench' && (variant === BENCHES.wood || variant === BENCHES.slats)
  softArtShadow(ctx, bench ? BENCH : CONTACT, night, ALPHA)
  ctx.drawImage(mixDistrictCell(feature, variant, finish, night), -SIZE * HALF, -SIZE * HALF, SIZE, SIZE)
  if (night && feature === 'city-festival') {
    const { x, y, radius, rim } = STALL
    const lamp = ctx.createRadialGradient(x, y, 0, x, y, radius)
    lamp.addColorStop(0, '#ffefb5ec')
    lamp.addColorStop(rim, '#ffaf5680')
    lamp.addColorStop(1, '#ffac4500')
    ctx.fillStyle = lamp
    ctx.fillRect(x - radius, y - radius, radius + radius, radius + radius)
  }
}
