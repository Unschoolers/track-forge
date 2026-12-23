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
    bands: [1.48, .78, .84], material: [1, 0],
    studioStops: [
      [0, '#11162730', '#0f172a38'],
      [.16, '#bacbde53', '#728dc756'],
      [.26, '#0c1428c4', '#081023c0'],
      [.39, '#09132754', '#09102050'],
      [.48, '#dceef79f', '#a8c8f6a8'],
      [.53, '#fbfefffa', '#d5e7ffef'],
      [.57, '#d7ecffbe', '#91b4e7ac'],
      [.64, '#06102162', '#050c1b64'],
      [.7, '#071322b9', '#060d1ec4'],
      [.82, '#d4ecfff0', '#accbffc8'],
      [.88, '#d3e8ff64', '#91b8f378'],
      [1, '#11162730', '#0f172a38'],
    ],
  },
  pearlescent: {
    bands: [1.20, .70, .22], material: [0, 1],
    studioStops: [
      [0, '#36ead800', '#36ead800'],
      [.2, '#21eac48c', '#24bdad91'],
      [.36, '#32c2f9b8', '#4e92e6ae'],
      [.48, '#9c7bffc2', '#9370eec2'],
      [.54, '#ed73ffd0', '#d479f9cc'],
      [.6, '#ff7dafb8', '#e982adab'],
      [.69, '#ffc2679a', '#e3b27090'],
      [.83, '#28ecd1ab', '#2eb6cba0'],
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
