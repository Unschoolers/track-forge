import type { SceneryPropKind } from '@/domain/track/trackEnvironment'

type OverheadBuildingKind = 'city-house' | 'city-building'
type OverheadCityKind = OverheadBuildingKind | 'city-bus-stop' | 'city-trash-bin'

export function isOverheadBuilding(kind: SceneryPropKind): kind is OverheadBuildingKind {
  return kind === 'city-house' || kind === 'city-building'
}

export function isOverheadCityProp(kind: SceneryPropKind): kind is OverheadCityKind {
  return isOverheadBuilding(kind) || kind === 'city-bus-stop' || kind === 'city-trash-bin'
}
