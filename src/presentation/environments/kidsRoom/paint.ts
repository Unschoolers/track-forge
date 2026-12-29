import type { PaintSources } from '../types'
import hardwood from '@/assets/environments/kids-room/hardwood.webp?url&no-inline'
import hardwoodNormal from '@/assets/normal-maps/environments/kids-room/hardwood.png?url&no-inline'
import knittedWool from '@/assets/environments/kids-room/knitted-wool.webp?url&no-inline'
import knittedWoolNormal from '@/assets/normal-maps/environments/kids-room/knitted-wool.png?url&no-inline'
import quilt from '@/assets/environments/kids-room/quilt.webp?url&no-inline'
import quiltNormal from '@/assets/normal-maps/environments/kids-room/quilt.png?url&no-inline'

export const KIDS_ROOM_PAINT = {
  0: { diffuse: hardwood, normal: hardwoodNormal },
  1: { diffuse: knittedWool, normal: knittedWoolNormal },
  2: { diffuse: quilt, normal: quiltNormal },
} as const satisfies PaintSources
