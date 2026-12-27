import { TAU } from '@/domain/config'

// A soft pair of longitudinal rubber/polished wheel paths. All variation is
// periodic across the complete strip, so closed loops have no new visible seam.
const WHEEL_PATH = {
  centerLeft: .32, centerRight: .68, wander: .016, width: .105,
  widthVariation: .015, darkness: .2, darknessVariation: .045,
  wanderFrequency: 2, widthFrequency: 3, darknessFrequency: 5,
} as const
const MIN_STRIP_SIZE = 2
const RIGHT_PHASE_DIVISOR = 3
const HERMITE = { quadratic: 3, cubic: 2 } as const
const RGBA_CHANNELS = 4
const RGB_CHANNELS = 3

function wheelPath(center: number, phase: number) {
  return {
    center: center + Math.sin(phase * WHEEL_PATH.wanderFrequency) * WHEEL_PATH.wander,
    radius: WHEEL_PATH.width + Math.sin(phase * WHEEL_PATH.widthFrequency) * WHEEL_PATH.widthVariation,
    darkness: WHEEL_PATH.darkness + Math.sin(phase * WHEEL_PATH.darknessFrequency) * WHEEL_PATH.darknessVariation,
  }
}

function wearAt(x: number, band: ReturnType<typeof wheelPath>): number {
  const t = Math.max(0, 1 - Math.abs(x - band.center) / band.radius)
  return t * t * (HERMITE.quadratic - HERMITE.cubic * t) * band.darkness
}

function shadePixel(pixels: Uint8ClampedArray, offset: number, darkness: number): void {
  for (let channel = 0; channel < RGB_CHANNELS; channel++) {
    const index = offset + channel
    const value = pixels[index]
    if (value === undefined) throw new Error('Asphalt sample outside strip')
    pixels[index] = value * (1 - darkness)
  }
}

/** Apply at artwork load only; keep original aggregate detail and every alpha. */
export function applyAsphaltWear(pixels: Uint8ClampedArray, width: number, height: number): void {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width < MIN_STRIP_SIZE || height < MIN_STRIP_SIZE ||
      pixels.length !== width * height * RGBA_CHANNELS) throw new Error('Invalid asphalt strip')
  for (let y = 0; y < height; y++) {
    const phase = y === height - 1 ? 0 : TAU * y / (height - 1)
    const left = wheelPath(WHEEL_PATH.centerLeft, phase)
    const right = wheelPath(WHEEL_PATH.centerRight, phase + Math.PI / RIGHT_PHASE_DIVISOR)
    for (let x = 0; x < width; x++) {
      const darkness = wearAt(x / (width - 1), left) + wearAt(x / (width - 1), right)
      if (darkness === 0) continue
      shadePixel(pixels, (y * width + x) * RGBA_CHANNELS, darkness)
    }
  }
}
