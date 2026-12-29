import { parseSharedTrackImport } from '@/application/library/trackImport'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { PAINT_FEATURES } from './paintCatalog'
import { DESERT_FEATURES, isDesertFeature } from '@/presentation/environments/desert/catalog'
import type { ZoneItem } from '@/presentation/environments/zoneItem'
import { prepareSceneryZones } from '@/presentation/environments/zonePresentation'

interface FinishCount {
  feature: string
  variant: number
  finish: number
  count: number
}

function countBy<T>(items: readonly T[], key: (item: T) => string): Record<string, number> {
  const counts = new Map<string, number>()
  for (const item of items) {
    const label = key(item)
    counts.set(label, (counts.get(label) ?? 0) + 1)
  }
  return Object.fromEntries([...counts].sort(([first], [second]) => first.localeCompare(second, 'en')))
}

function countFinishes(items: readonly ZoneItem[]): FinishCount[] {
  const counts = new Map<string, FinishCount>()
  for (const item of items) {
    const { finish } = item
    const desert = isDesertFeature(item.feature) ? DESERT_FEATURES[item.feature] : undefined
    const outpost = desert?.sheet === 'outposts'
    const feature = outpost ? 'desert-outposts' : item.feature
    const variant = outpost ? desert.offset + item.variant : item.variant
    if (finish === undefined && !PAINT_FEATURES.has(feature)) continue
    // Zone stamps draw paintable features with finish zero when none is specified.
    const resolvedFinish = finish ?? 0
    const key = `${feature}:${variant}:${resolvedFinish}`
    const existing = counts.get(key)
    if (existing) existing.count++
    else counts.set(key, { feature, variant, finish: resolvedFinish, count: 1 })
  }
  return [...counts.values()].sort((first, second) =>
    first.feature.localeCompare(second.feature, 'en') || first.variant - second.variant || first.finish - second.finish)
}

/** Inspect the active paint and generated placement without retaining the imported course. */
export async function paintReference(content: string) {
  const imported = await parseSharedTrackImport(content)
  if (!imported.ok) throw new Error(imported.message)
  const { track } = imported
  const zones = activeSceneryZones(track)
  const placements = prepareSceneryZones(track, buildTrackGeometry(track), zones)?.all() ?? []

  return {
    environment: normalizeTrackEnvironmentId(track.environmentId),
    name: track.name,
    zoneCells: zones.length,
    paintChunks: activeTexturePaint(track).length,
    trees: track.trees.length,
    propsByKind: countBy(track.scenery ?? [], prop => prop.kind),
    placementsByKind: countBy(placements, item => item.kind),
    placementsByFeature: countBy(placements, item => item.feature),
    finishes: countFinishes(placements),
  }
}
