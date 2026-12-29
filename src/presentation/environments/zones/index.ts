import { ROAD_DECORATIONS, type RoadDecoration, type RoadDecorationBrush } from '@/domain/track/roadDecoration'
import type { SceneryZones, ZoneKind } from '@/domain/track/sceneryZones'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import { MARINA } from '../marinaLayout'
import { DESERT_ZONES } from '../desert/zones'
import { CITY_ZONES } from '../cityscape/zones'
import { FEATURE_LAYOUTS } from './layouts'
import { MEADOW_ZONES } from '../meadow/zones'
import { KIDS_ROOM_ZONES } from '../kidsRoom/zones'
import type { ZoneDefinition, ZoneDefinitions } from './types'

export const MAX_CROWD_GROWTH = 1.28

const STANDARD_DECORATIONS = ['crosswalk', 'arrows', 'cones', 'curbs'] as const
const CITY_SHARED_DECORATIONS = ['crosswalk', 'arrows', 'highway', 'chevrons', 'cones', 'cones-left', 'cones-right', 'curbs'] as const

function decorationPalette(base: readonly RoadDecoration[], definitions: ZoneDefinitions, unpainted: readonly RoadDecoration[]) {
  // The editor replaces the immutable grid when a stroke changes it.
  const choicesByGrid = new WeakMap<SceneryZones, readonly RoadDecoration[]>()
  return (zones: SceneryZones): readonly RoadDecoration[] => {
    if (zones.length === 0) return unpainted
    const cached = choicesByGrid.get(zones)
    if (cached) return cached
    const kinds = new Set<ZoneKind>()
    for (const zone of zones) kinds.add(zone.kind)

    const unlocked = new Set(base)
    for (const kind of kinds) {
      for (const decoration of definitions[kind]?.trackDecorations ?? []) unlocked.add(decoration)
    }

    const choices = unlocked.size === base.length ? base : ROAD_DECORATIONS.filter(choice => unlocked.has(choice))
    choicesByGrid.set(zones, choices)
    return choices
  }
}

// Compute bounds once. Windowed plans need the largest possible neighbor,
// including variable habitats and the separate shore placement pass.
function catalog(
  definitions: ZoneDefinitions, baseDecorations: readonly RoadDecoration[],
  unpaintedDecorations = baseDecorations,
) {
  const rules = Object.values(definitions).flatMap(zone => zone.rules)
  const streets = rules.some(rule => rule.gridPeriod && FEATURE_LAYOUTS[rule.feature].gridAligned)
  const marina = Boolean(definitions['city-industrial'])
  const maxSpacing = Math.max(marina ? MARINA.spacing : 0, ...rules.map(rule =>
    rule.maxSize * (rule.spacing ?? FEATURE_LAYOUTS[rule.feature].spacing)))
  const maxSize = Math.max(marina ? MARINA.size : 0, ...rules.map(rule =>
    rule.maxSize * (rule.feature === 'crowd' ? MAX_CROWD_GROWTH : 1)))
  return { definitions, streets, maxSpacing, maxSize, decorationChoices: decorationPalette(baseDecorations, definitions, unpaintedDecorations) }
}

export const ZONE_CATALOGS: Readonly<Record<TrackEnvironmentId, ReturnType<typeof catalog>>> = {
  grass: catalog(MEADOW_ZONES, STANDARD_DECORATIONS),
  cityscape: catalog(CITY_ZONES, CITY_SHARED_DECORATIONS, ROAD_DECORATIONS),
  desert: catalog(DESERT_ZONES, ['crosswalk', 'arrows', 'highway', 'cones', 'curbs']),
  'kids-room': catalog(KIDS_ROOM_ZONES, STANDARD_DECORATIONS),
}

export const MAX_ZONE_ITEM_SIZE = Math.max(...Object.values(ZONE_CATALOGS).map(entry => entry.maxSize))

export function decorationChoicesForEnvironment(environment: TrackEnvironmentId, zones: SceneryZones): readonly RoadDecoration[] {
  return ZONE_CATALOGS[environment].decorationChoices(zones)
}

export function availableDecorationBrush(choices: readonly RoadDecoration[], selected: RoadDecorationBrush): RoadDecorationBrush {
  return selected === 'erase' || choices.includes(selected) ? selected : choices[0] ?? 'erase'
}

/** Share the exact active layer and normalized selection between the dock and
 * pointer input. An uninitialized editor uses the standard unpainted palette. */
export function editorDecorationPalette(
  editor: Parameters<typeof activeSceneryZones>[0] | undefined, selected: RoadDecorationBrush = 'crosswalk',
) {
  const environment = normalizeTrackEnvironmentId(editor?.environmentId)
  const choices = decorationChoicesForEnvironment(environment, editor ? activeSceneryZones(editor) : [])
  return { choices, brush: availableDecorationBrush(choices, selected) }
}

export function zoneDefinition(environment: TrackEnvironmentId, kind: ZoneKind): ZoneDefinition {
  const definition = ZONE_CATALOGS[environment]?.definitions[kind]
  if (!definition) throw new Error(`Unknown zone: ${environment}/${kind}`)
  return definition
}

export function zoneBrushInfo(environment: TrackEnvironmentId, kind: ZoneKind | 'erase') {
  if (kind === 'erase') return { short: 'Erase', full: 'Erase zones', hint: 'Erase zones · Keep ground paint' }
  const { short, full, guidance } = zoneDefinition(environment, kind)
  return { short, full, hint: `${full} · ${guidance}` }
}
