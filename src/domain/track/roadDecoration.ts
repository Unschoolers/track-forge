/** Visual treatment of the outgoing road section. It never selects a surface. */
export const ROAD_DECORATIONS = [
  'crosswalk', 'arrows', 'highway', 'chevrons',
  'cones', 'cones-left', 'cones-right', 'curbs',
  'bus-stop', 'parking', 'patches', 'intersection',
] as const

export type RoadDecoration = typeof ROAD_DECORATIONS[number]
export type RoadDecorationBrush = RoadDecoration | 'erase'

export function isRoadDecoration(value: unknown): value is RoadDecoration {
  return ROAD_DECORATIONS.some(kind => kind === value)
}
