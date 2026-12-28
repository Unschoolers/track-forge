import { WORLD_LIGHTING } from './lighting'

const { x, y } = WORLD_LIGHTING.sunShadowDirection
export const DEFAULT_GROUND_SUN = { intensity: 1.3, ambient: .50, angle: Math.atan2(-y, -x) } as const

/** Fixed sun shading in texture space; flat normals preserve the diffuse color.
 * +X right, +Y up. The world-space angle uses screen Y down. */
export interface GroundSunConfig {
  readonly angle: number
  readonly intensity: number
  readonly ambient: number
}

const RGBA = 4
const BLUE = 2
const NORMAL_ZERO = 128
const NORMAL_UP = 255
const SUN_SLOPE = 1.55
const GROUND_SUN_COLOR_SEPARATION = 0.36

export function shadeGroundPixels(diffuse: Uint8ClampedArray, normals: Uint8ClampedArray, config: GroundSunConfig): void {
  if (diffuse.length !== normals.length || diffuse.length % RGBA !== 0) throw new RangeError('Ground normal and diffuse pixels must align')
  const horizontal = 1 / Math.hypot(1, 1 / SUN_SLOPE)
  const lx = Math.cos(config.angle) * horizontal
  const ly = -Math.sin(config.angle) * horizontal
  const lz = horizontal / SUN_SLOPE
  const strength = config.intensity * (1 - config.ambient)
  for (let i = 0; i < diffuse.length; i += RGBA) {
    const nx = (normals[i] ?? NORMAL_ZERO) - NORMAL_ZERO
    const ny = (normals[i + 1] ?? NORMAL_ZERO) - NORMAL_ZERO
    const nz = (normals[i + BLUE] ?? NORMAL_UP) - NORMAL_ZERO
    // Byte normals are bounded. Normalize in byte units to avoid three
    // divisions and the general-purpose overflow checks in Math.hypot.
    const length = Math.sqrt(nx * nx + ny * ny + nz * nz)
    const dot = length > 0 ? Math.max(0, (nx * lx + ny * ly + nz * lz) / length) : lz
    const response = strength * (dot - lz)
    const multiplier = Math.max(0, 1 + response)
    const colorSeparation = response * GROUND_SUN_COLOR_SEPARATION
    diffuse[i] = (diffuse[i] ?? 0) * (multiplier + colorSeparation)
    diffuse[i + 1] = (diffuse[i + 1] ?? 0) * multiplier
    diffuse[i + BLUE] = (diffuse[i + BLUE] ?? 0) * (multiplier - colorSeparation)
  }
}

export function bakeGroundSun(source: HTMLImageElement | HTMLCanvasElement, normal: HTMLImageElement,
  config: GroundSunConfig): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = source instanceof HTMLImageElement ? source.naturalWidth : source.width
  canvas.height = source instanceof HTMLImageElement ? source.naturalHeight : source.height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('Could not create ground sunlight canvas')
  context.drawImage(normal, 0, 0, canvas.width, canvas.height)
  const normals = context.getImageData(0, 0, canvas.width, canvas.height)
  context.clearRect(0, 0, canvas.width, canvas.height)
  context.drawImage(source, 0, 0, canvas.width, canvas.height)
  const diffuse = context.getImageData(0, 0, canvas.width, canvas.height)
  shadeGroundPixels(diffuse.data, normals.data, config)
  context.putImageData(diffuse, 0, 0)
  return canvas
}
