import { motionCrop } from '@/phaser/rendering/zoneMotionAtlas'
import { paintedBounds } from '@/phaser/rendering/zoneTileTrim'
import { DESERT_FEATURES } from '@/presentation/environments/desert/catalog'
import { drawMarqueeBulbs } from '@/presentation/environments/desert/lights'
import { outpostFocus, outpostMotion } from '@/presentation/environments/desert/outpostLighting'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'

const HALF = .5
const SIZE = { casino: 160, roadhouse: 52 }
const ROOF = { span: 108, x: 0, y: 0 }

function verifyFixture(feature: keyof typeof SIZE, variant: number) {
  const size = SIZE[feature]
  const { left, top, width, height } = motionCrop({ feature, size })
  const focus = feature === 'casino' ? ROOF : outpostFocus(feature, variant)
  const scale = size / focus.span
  const { context } = createArtCanvas(size, size, { willReadFrequently: true })
  // Union the four poses before reading the canvas. Include every glow and
  // require a transparent pixel between the lit artwork and the sampling edge.
  context.setTransform(scale, 0, 0, scale, size * HALF - focus.x * scale, size * HALF - focus.y * scale)
  for (let frame = 0; frame < ZONE_ANIMATION_FRAMES; frame++) {
    if (feature === 'casino') drawMarqueeBulbs(context, variant, frame)
    else outpostMotion(context, feature, variant, frame)
  }
  const ink = paintedBounds(context.getImageData(0, 0, size, size))
  if (!ink || ink.left <= left || ink.top <= top || ink.right >= left + width || ink.bottom >= top + height) {
    throw new Error(`Desert motion crop needs a clear border for ${feature} ${variant}`)
  }
}

export function verifyDesertMotionCrops() {
  for (const feature of ['casino', 'roadhouse'] as const) {
    for (let variant = 0; variant < DESERT_FEATURES[feature].count; variant++) verifyFixture(feature, variant)
  }
}
