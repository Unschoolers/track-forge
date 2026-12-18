import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'

export const VEHICLE_NEON_TEXTURE_SIZE = 64

export function paintVehicleNeon(ctx: CanvasRenderingContext2D, paint: PaintColor): void {
  const size = VEHICLE_NEON_TEXTURE_SIZE
  const center = size / 2
  const color = PAINT_COLORS[paint].swatch
  const gradient = ctx.createRadialGradient(center, center, 0, center, center, center - 1)
  for (const [offset, alpha] of [[0, ''], [.44, 'f0'], [.65, 'b0'], [.82, '40'], [1, '00']] as const) {
    gradient.addColorStop(offset, color + alpha)
  }
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, size, size)
}

export function vehicleNeonSize(width: number, height: number) {
  return { width: width * 1.55, height: height * 2.05 }
}

export function vehicleNeonAlpha(night: boolean): number {
  return night ? .93 : .68
}
