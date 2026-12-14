import type { SurfaceId } from '@/domain/model'
import type { RoadPathPoint } from '@/domain/track/pathBuilder'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { kidsRoomRoadStrokes, type RoadMaterialStroke } from './kidsRoomRoadStrokes'

import { meadowRoadTileStrokes } from './meadowRoadTile'

type RoadPoint = Pick<RoadPathPoint, 'x' | 'y' | 'distance'>

const DESERT_COLORS = {
  day: { shoulder: 0xeacda2, crack: 0x484239, ripple: 0xffd899, rut: 0x92633a, grain: 0xffe6b2, glint: 0xf7ffff, scuff: 0x8cbec7, seam: 0xffffff },
  night: { shoulder: 0xb4a083, crack: 0x24252a, ripple: 0xdbac73, rut: 0x513923, grain: 0xd7b47d, glint: 0xa4cfdf, scuff: 0x709bb2, seam: 0x91bdc7 },
} as const

const CITY_COLORS = {
  day: { aggregate: 0x8b9296, tar: 0x273238, seam: 0x30383c, gravel: 0xd8c9b2, scrape: 0x5e5c55, grit: 0xe4d7ba, glint: 0xf2ffff, edge: 0xffffff, crossing: 0xa8dfe7 },
  night: { aggregate: 0xb3b9bd, tar: 0x111c24, seam: 0x111c23, gravel: 0xb1aba0, scrape: 0x292f32, grit: 0xc3bfb5, glint: 0x9ecddd, edge: 0x8ab9c8, crossing: 0x658d9f },
} as const

type DrawStroke = (offsets: readonly [number, number, number, number], color: number, alpha: number, width: number) => void

function desertMaterialStrokes(draw: DrawStroke, surface: SurfaceId, jitter: number, mark: number, night: boolean): void {
  const colors = DESERT_COLORS[night ? 'night' : 'day']
  if (surface === 'street') {
    // Pale dust trapped at the shoulder, fine heat-weathered cracks.
    draw([-15, -31, 16, -31], colors.shoulder, 0.4, 2)
    draw([-15, 31, 16, 31], colors.shoulder, 0.4, 2)
    draw([-8, jitter, 6, jitter - 5], colors.crack, 0.34, 1.5)
  } else if (surface === 'dirt') {
    // Wind-sculpted sand ripples across the track, plus ruts.
    draw([0, -26, -3, 25], colors.ripple, 0.48, 1.8)
    draw([4, -24, 1, 25], colors.rut, 0.28, 1.6)
    draw([-9, jitter, 5, jitter], colors.grain, 0.43, 1.4)
  } else {
    // Pale reflective salt/ice crust stays unmistakably slippery.
    draw([-19, jitter, 18, jitter + 2], colors.glint, 0.72, 2)
    draw([-3, -13, 7, -6], colors.scuff, 0.45, 1.4)
    if (mark % 3 === 0) draw([0, -23, 0, 23], colors.seam, 0.35, 1.3)
  }
}

function cityMaterialStrokes(draw: DrawStroke, surface: SurfaceId, jitter: number, mark: number, night: boolean): void {
  const colors = CITY_COLORS[night ? 'night' : 'day']
  if (surface === 'street') {
    // Tar seams and sparse tiny road aggregate; no repeated tile grid.
    draw([-8, jitter, 7, jitter + 1], colors.aggregate, 0.3, 1.2)
    draw([-4, jitter - 9, 3, jitter - 11], colors.tar, 0.35, 1.8)
    if (mark % 3 === 0) draw([0, -29, 0, 29], colors.seam, 0.38, 2.3)
  } else if (surface === 'dirt') {
    // Construction gravel, grit and rough scrape marks.
    draw([-12, jitter - 8, 12, jitter - 4], colors.gravel, 0.38, 2.4)
    draw([-4, jitter + 8, 3, jitter + 11], colors.scrape, 0.48, 2.6)
    draw([4, jitter - 18, 9, jitter - 21], colors.grit, 0.42, 1.4)
  } else {
    // Long sharp glints make frozen urban pavement read as slick.
    draw([-19, jitter, 18, jitter + 1], colors.glint, 0.74, 2.1)
    draw([-8, -21, 11, -21], colors.edge, 0.44, 1.5)
    if (mark % 4 === 0) draw([-3, -28, 3, 28], colors.crossing, 0.3, 1.4)
  }
}

/**
 * Distance-anchored, deterministic material detail shared by race, editor
 * and flyover. Decorations do not alter road geometry, grip or saved tracks.
 * Renderers build strokes only when creating their static road geometry.
 */
export function environmentRoadStrokes(
  environment: TrackEnvironmentId,
  surface: SurfaceId,
  from: RoadPoint,
  { to, night, loopLength }: { to: RoadPoint; night: boolean; loopLength?: number | undefined },
): readonly RoadMaterialStroke[] {
  if (environment === 'kids-room') return kidsRoomRoadStrokes(surface, from, to, night)
  if (environment === 'grass') return meadowRoadTileStrokes(surface, from, to, night, loopLength)
  const dx = to.x - from.x
  const dy = to.y - from.y
  const length = Math.hypot(dx, dy)
  const span = to.distance - from.distance
  if (length < 0.001 || span <= 0 ||
      ![from.x, from.y, from.distance, to.x, to.y, to.distance].every(Number.isFinite)) return []

  const tangentX = dx / length
  const tangentY = dy / length
  const normalX = -tangentY
  const normalY = tangentX
  // Fewer marks on asphalt; frequent directional grains on loose material.
  const interval = surface === 'street' ? 72 : surface === 'dirt' ? 34 : 48
  const first = Math.floor(from.distance / interval) + 1
  const last = Math.min(Math.floor(to.distance / interval), first + 31)
  const strokes: RoadMaterialStroke[] = []
  const drawAt = (centerX: number, centerY: number): DrawStroke => ([along1, across1, along2, across2], color, alpha, width) => {
    strokes.push({
      start: { x: centerX + tangentX * along1 + normalX * across1,
        y: centerY + tangentY * along1 + normalY * across1 },
      end: { x: centerX + tangentX * along2 + normalX * across2,
        y: centerY + tangentY * along2 + normalY * across2 },
      color, alpha, width,
    })
  }

  for (let mark = first; mark <= last; mark += 1) {
    const t = (mark * interval - from.distance) / span
    const x = from.x + dx * t
    const y = from.y + dy * t
    const jitter = ((Math.imul(mark + 19, 2654435761) >>> 8) % 27) - 13
    switch (environment) {
      case 'desert': desertMaterialStrokes(drawAt(x, y), surface, jitter, mark, night); break
      case 'cityscape': cityMaterialStrokes(drawAt(x, y), surface, jitter, mark, night); break
    }
  }
  return strokes
}
