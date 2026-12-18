import { PAINT_COLORS, type PaintColor } from '@/domain/progression/carPaint'

// Authored in the 256 × 116 source coordinates. The charcoal enamel has no
// usable hue. Trace the hood either side of the leather strap, tail and wings.
const PANELS = [
  'M173 28 H201 V84 H172 Q174 57 173 28 Z',
  'M209 28 H232 Q237 28 234 35 V78 Q236 83 232 84 H209 Z',
  'M24 32 L45 28 Q41 33 41 44 V73 Q41 81 45 85 L24 84 Z',
  'M14 26 V17 Q14 12 22 12 H70 Q77 12 80 17 H154 V23 H49 L37 26 Z',
  'M174 17 H183 Q185 12 193 12 H237 Q245 12 245 17 V23 H174 Z',
  'M14 90 L45 89 H87 V95 H100 V90 H123 V95 H136 V90 H154 V105 H78 L71 103 H21 Q14 103 14 99 Z',
  'M174 90 H245 V99 Q245 103 237 103 H192 L181 105 H174 Z',
].join(' ')

const PANEL_MIDTONE = 65
const HIGHLIGHT_RANGE = 130
const BYTE_MAX = 255
const CHANNELS = 4
const ALPHA = CHANNELS - 1
const HEX_CHANNEL_LENGTH = 2
const RGB_STARTS = [1, 3, 5] as const

/** Keep the source shadows and specular highlights, including on white/black finishes. */
export function recolorVintagePanels(context: CanvasRenderingContext2D, pixels: ImageData, paint: PaintColor): ImageData {
  const { width, height, data } = pixels
  context.clearRect(0, 0, width, height)
  context.fill(new Path2D(PANELS))
  const mask = context.getImageData(0, 0, width, height)
  const swatch = PAINT_COLORS[paint].swatch
  const rgb = RGB_STARTS.map(start => Number.parseInt(swatch.slice(start, start + HEX_CHANNEL_LENGTH), 16))
  for (let i = 0; i < data.length; i += CHANNELS) {
    const coverage = (mask.data[i + ALPHA] ?? 0) / BYTE_MAX
    if (!coverage) continue
    const value = data[i + 1] ?? 0
    const shade = Math.min(1, value / PANEL_MIDTONE)
    const highlight = Math.min(1, Math.max(0, (value - PANEL_MIDTONE) / HIGHLIGHT_RANGE))
    for (let channel = 0; channel < rgb.length; channel++) {
      const tint = rgb[channel] ?? 0
      const finish = tint * shade + (BYTE_MAX - tint) * highlight
      data[i + channel] = (data[i + channel] ?? 0) * (1 - coverage) + finish * coverage
    }
    mask.data[i + ALPHA] = coverage * (data[i + ALPHA] ?? 0)
  }
  return mask
}
