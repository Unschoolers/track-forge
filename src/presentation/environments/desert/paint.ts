import type { PaintSources } from '../types'
import sandstone from '@/assets/environments/desert/sandstone.webp?url&no-inline'
import sandstoneNormal from '@/assets/normal-maps/environments/desert/sandstone.png?url&no-inline'
import oasis from '@/assets/environments/desert/oasis.webp?url&no-inline'
import oasisNormal from '@/assets/normal-maps/environments/desert/oasis.png?url&no-inline'
import terrazzo from '@/assets/environments/desert/terrazzo.webp?url&no-inline'
import terrazzoNormal from '@/assets/normal-maps/environments/desert/terrazzo.png?url&no-inline'

export const DESERT_PAINT = {
  0: { diffuse: sandstone, normal: sandstoneNormal },
  1: { diffuse: oasis, normal: oasisNormal },
  2: { diffuse: terrazzo, normal: terrazzoNormal },
} as const satisfies PaintSources
