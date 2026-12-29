import type { ZoneKind } from '@/domain/track/sceneryZones'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { MARINA } from '../marinaLayout'
import { DESERT_ZONES } from '../desert/zones'
import { CITY_ZONES } from '../cityscape/zones'
import { FEATURE_LAYOUTS } from './layouts'
import { MEADOW_ZONES } from '../meadow/zones'
import { KIDS_ROOM_ZONES } from '../kidsRoom/zones'
import type { ZoneDefinition, ZoneDefinitions } from './types'

export const MAX_CROWD_GROWTH = 1.28

// Compute bounds once. Windowed plans need the largest possible neighbor,
// including variable habitats and the separate shore placement pass.
function catalog(definitions: ZoneDefinitions) {
  const rules = Object.values(definitions).flatMap(zone => zone.rules)
  const streets = rules.some(rule => rule.gridPeriod && FEATURE_LAYOUTS[rule.feature].gridAligned)
  const marina = Boolean(definitions['city-industrial'])
  const maxSpacing = Math.max(marina ? MARINA.spacing : 0, ...rules.map(rule =>
    rule.maxSize * (rule.spacing ?? FEATURE_LAYOUTS[rule.feature].spacing)))
  const maxSize = Math.max(marina ? MARINA.size : 0, ...rules.map(rule =>
    rule.maxSize * (rule.feature === 'crowd' ? MAX_CROWD_GROWTH : 1)))
  return { definitions, streets, maxSpacing, maxSize }
}

export const ZONE_CATALOGS: Readonly<Record<TrackEnvironmentId, ReturnType<typeof catalog> | undefined>> = {
  grass: catalog(MEADOW_ZONES),
  cityscape: catalog(CITY_ZONES),
  desert: catalog(DESERT_ZONES),
  'kids-room': catalog(KIDS_ROOM_ZONES),
}

export const MAX_ZONE_ITEM_SIZE = Math.max(...Object.values(ZONE_CATALOGS).map(entry => entry?.maxSize ?? 0))

export function zoneDefinition(environment: TrackEnvironmentId, kind: ZoneKind): ZoneDefinition {
  const definition = ZONE_CATALOGS[environment]?.definitions[kind]
  if (!definition) throw new Error(`Unknown zone: ${environment}/${kind}`)
  return definition
}

export function zoneBrushInfo(environment: TrackEnvironmentId, kind: ZoneKind | 'erase') {
  if (kind === 'erase') return { short: 'Erase', full: 'Erase zones', hint: 'Erase zones · Brush over paint' }
  const { short, full, guidance } = zoneDefinition(environment, kind)
  return { short, full, hint: `${full} · ${guidance}` }
}
