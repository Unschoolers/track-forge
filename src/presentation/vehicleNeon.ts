import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'

export const VEHICLE_NEON_TEXTURE_SIZE = 64
const NEON = { width: 1.55, height: 2.05, night: .93, day: .68, radius: VEHICLE_NEON_TEXTURE_SIZE / 2 } as const
const STOPS = [[0, ''], [.44, 'f0'], [.65, 'b0'], [.82, '40'], [1, '00']] as const

export function paintVehicleNeon(ctx: CanvasRenderingContext2D, paint: PaintColor): void {
  const size = VEHICLE_NEON_TEXTURE_SIZE
  const center = NEON.radius
  const color = PAINT_COLORS[paint].swatch
  const gradient = ctx.createRadialGradient(center, center, 0, center, center, center - 1)
  for (const [offset, alpha] of STOPS) {
    gradient.addColorStop(offset, color + alpha)
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
}

export function vehicleNeonSize(width: number, height: number) {
  return { width: width * NEON.width, height: height * NEON.height }
}

export function vehicleNeonAlpha(night: boolean): number {
  return night ? NEON.night : NEON.day
}
