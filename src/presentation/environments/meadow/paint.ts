import type { PaintSources } from '../types'
import dryGrass from '@/assets/environments/meadow/dry-grass.webp?url&no-inline'
import dryGrassNormal from '@/assets/normal-maps/environments/meadow/dry-grass.png?url&no-inline'
import soil from '@/assets/environments/meadow/soil.webp?url&no-inline'
import soilNormal from '@/assets/normal-maps/environments/meadow/soil.png?url&no-inline'
import gravel from '@/assets/environments/meadow/gravel.webp?url&no-inline'
import gravelNormal from '@/assets/normal-maps/environments/meadow/gravel.png?url&no-inline'

export const MEADOW_PAINT = {
  0: { diffuse: dryGrass, normal: dryGrassNormal },
  1: { diffuse: soil, normal: soilNormal },
  2: { diffuse: gravel, normal: gravelNormal },
} as const satisfies PaintSources
