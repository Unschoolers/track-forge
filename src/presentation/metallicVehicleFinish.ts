import type { ShopAppearance } from '@/domain/progression/shopAppearance'

type GradientStop = readonly [offset: number, day: string, night: string]

export interface FinishStyle {
  readonly studioStops: readonly GradientStop[]
  readonly bands: readonly [highlight: number, sky: number, shadow: number]
  readonly material: readonly [chromeContrast: number, pearlTint: number]
}

export const METALLIC_STUDIO_ANGLE = -1.15

const FINISH_STYLES = {
  metallic: {
    bands: [.90, .40, .30], material: [0, 0],
    studioStops: [
      [0, '#16213900', '#16213900'],
      [.26, '#17213354', '#0b193d34'],
      [.39, '#16213900', '#16213900'],
      [.48, '#fff3cf9c', '#769dd967'],
      [.54, '#fff8e6f0', '#c3dfffed'],
      [.57, '#e9f5ff83', '#8ab5f365'],
      [.62, '#2e496700', '#2e496700'],
      [.71, '#202e4c60', '#101b3b42'],
      [.84, '#d9eeff75', '#b5d1ff43'],
      [1, '#b5d1ff00', '#b5d1ff00'],
    ],
  },
  chrome: {
    bands: [1.48, .78, .65], material: [1, 0],
    studioStops: [
      [0, '#11162700', '#0f172a00'],
      [.16, '#bacbde53', '#728dc756'],
      [.26, '#131e32ad', '#0c1637b5'],
      [.39, '#0c183a25', '#0b163b28'],
      [.48, '#dceef79f', '#a8c8f6a8'],
      [.53, '#fbfefffa', '#d5e7ffef'],
      [.57, '#d7ecffbe', '#91b4e7ac'],
      [.64, '#07172838', '#091a403d'],
      [.7, '#0b182e9b', '#0b18438b'],
      [.82, '#d4ecfff0', '#accbffc8'],
      [.88, '#d3e8ff64', '#91b8f378'],
      [1, '#93beec00', '#6b98d700'],
    ],
  },
  pearlescent: {
    bands: [1.02, .55, .22], material: [0, .87],
    studioStops: [
      [0, '#36ead800', '#36ead800'],
      [.2, '#6ff5d55b', '#4cbab968'],
      [.36, '#8ebff986', '#789eeb7d'],
      [.48, '#c2b4ffa6', '#a89df4a2'],
      [.54, '#f5c7ffd0', '#c6b4ffd2'],
      [.6, '#ffc7c38f', '#cc9ee999'],
      [.69, '#ffe5ae45', '#9dace85c'],
      [.83, '#88f0db80', '#66bbec77'],
      [1, '#6bf8e000', '#61acea00'],
    ],
  },
} as const satisfies Record<Exclude<ShopAppearance['finish'], 'matte'>, FinishStyle>

export function finishStyle(finish: ShopAppearance['finish']): FinishStyle | undefined {
  return finish === 'matte' ? undefined : FINISH_STYLES[finish]
}

/** Two banks of reflected sky and shadow. The mask is the same painted
 * footprint as the diffuse bitmap, including transparent edge coverage. */
export function drawMetallicReflection(
  context: CanvasRenderingContext2D, mask: HTMLCanvasElement, angle: number, night: boolean, style: FinishStyle = FINISH_STYLES.metallic,
): void {
  const { width, height } = mask
  const dx = Math.cos(angle), dy = Math.sin(angle)
  const reach = Math.hypot(width * dx, height * dy) * .42
  const gradient = context.createLinearGradient(
    width / 2 - dx * reach, height / 2 - dy * reach,
    width / 2 + dx * reach, height / 2 + dy * reach,
  )
  for (const [offset, dayColor, nightColor] of style.studioStops) gradient.addColorStop(offset, night ? nightColor : dayColor)
  context.clearRect(0, 0, width, height)
  context.fillStyle = gradient
  context.fillRect(0, 0, width, height)
  context.globalCompositeOperation = 'destination-in'
  context.drawImage(mask, 0, 0)
  context.globalCompositeOperation = 'source-over'
}
