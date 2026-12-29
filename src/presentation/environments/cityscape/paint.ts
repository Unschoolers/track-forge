import type { PaintSources } from '../types'
import concrete from '@/assets/environments/cityscape/concrete.webp?url&no-inline'
import concreteNormal from '@/assets/normal-maps/environments/cityscape/concrete.png?url&no-inline'
import stone from '@/assets/environments/cityscape/brick-paving.webp?url&no-inline'
import stoneNormal from '@/assets/normal-maps/environments/cityscape/brick-paving.png?url&no-inline'
import asphalt from '@/assets/environments/cityscape/service-asphalt.webp?url&no-inline'
import asphaltNormal from '@/assets/normal-maps/environments/cityscape/service-asphalt.png?url&no-inline'

export const CITY_PAINT = {
  0: { diffuse: concrete, normal: concreteNormal },
  1: { diffuse: stone, normal: stoneNormal },
  2: { diffuse: asphalt, normal: asphaltNormal },
} as const satisfies PaintSources
