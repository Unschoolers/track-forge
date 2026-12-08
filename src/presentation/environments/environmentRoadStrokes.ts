import type { SurfaceId } from '@/domain/model'
import type { RoadPathPoint } from '@/domain/track/pathBuilder'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { kidsRoomRoadStrokes, type RoadMaterialStroke } from './kidsRoomRoadStrokes'

import { meadowRoadTileStrokes } from './meadowRoadTile'

type RoadPoint = Pick<RoadPathPoint, 'x' | 'y' | 'distance'>

const DESERT_COLORS = {
  day: [0xeacda2, 0x484239, 0xffd899, 0x92633a, 0xffe6b2, 0xf7ffff, 0x8cbec7, 0xffffff],
  night: [0xb4a083, 0x24252a, 0xdbac73, 0x513923, 0xd7b47d, 0xa4cfdf, 0x709bb2, 0x91bdc7],
} as const

const CITY_COLORS = {
  day: [0x8b9296, 0x273238, 0x30383c, 0xd8c9b2, 0x5e5c55, 0xe4d7ba, 0xf2ffff, 0xffffff, 0xa8dfe7],
  night: [0xb3b9bd, 0x111c24, 0x111c23, 0xb1aba0, 0x292f32, 0xc3bfb5, 0x9ecddd, 0x8ab9c8, 0x658d9f],
} as const

type DrawStroke = (offsets: readonly [number, number, number, number], color: number, alpha: number, width: number) => void

function desertMaterialStrokes(draw: DrawStroke, surface: SurfaceId, jitter: number, mark: number, night: boolean): void {
  const colors = DESERT_COLORS[night ? 'night' : 'day']
  if (surface === 'street') {
    // Pale dust trapped at the shoulder, fine heat-weathered cracks.
    draw([-15, -31, 16, -31], colors[0], 0.4, 2)
    draw([-15, 31, 16, 31], colors[0], 0.4, 2)
    draw([-8, jitter, 6, jitter - 5], colors[1], 0.34, 1.5)
  } else if (surface === 'dirt') {
    // Wind-sculpted sand ripples across the track, plus ruts.
    draw([0, -26, -3, 25], colors[2], 0.48, 1.8)
    draw([4, -24, 1, 25], colors[3], 0.28, 1.6)
    draw([-9, jitter, 5, jitter], colors[4], 0.43, 1.4)
  } else {
    // Pale reflective salt/ice crust stays unmistakably slippery.
    draw([-19, jitter, 18, jitter + 2], colors[5], 0.72, 2)
    draw([-3, -13, 7, -6], colors[6], 0.45, 1.4)
    if (mark % 3 === 0) draw([0, -23, 0, 23], colors[7], 0.35, 1.3)
  }
}

function cityMaterialStrokes(draw: DrawStroke, surface: SurfaceId, jitter: number, mark: number, night: boolean): void {
  const colors = CITY_COLORS[night ? 'night' : 'day']
  if (surface === 'street') {
    // Tar seams and sparse tiny road aggregate; no repeated tile grid.
    draw([-8, jitter, 7, jitter + 1], colors[0], 0.3, 1.2)
    draw([-4, jitter - 9, 3, jitter - 11], colors[1], 0.35, 1.8)
    if (mark % 3 === 0) draw([0, -29, 0, 29], colors[2], 0.38, 2.3)
  } else if (surface === 'dirt') {
    // Construction gravel, grit and rough scrape marks.
    draw([-12, jitter - 8, 12, jitter - 4], colors[3], 0.38, 2.4)
    draw([-4, jitter + 8, 3, jitter + 11], colors[4], 0.48, 2.6)
    draw([4, jitter - 18, 9, jitter - 21], colors[5], 0.42, 1.4)
  } else {
    // Long sharp glints make frozen urban pavement read as slick.
    draw([-19, jitter, 18, jitter + 1], colors[6], 0.74, 2.1)
    draw([-8, -21, 11, -21], colors[7], 0.44, 1.5)
    if (mark % 4 === 0) draw([-3, -28, 3, 28], colors[8], 0.3, 1.4)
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
  to: RoadPoint,
  night: boolean,
  loopLength?: number,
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
