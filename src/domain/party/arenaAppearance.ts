import { TextureStroke } from '@/domain/editor/textureBrush'
import { appearanceLayerKey } from '@/domain/track/environmentAppearance'
import { compareZoneCells, MAX_ZONE_SEED, ZONE_CELL_SIZE, zoneKindsForEnvironment, type ZoneCell } from '@/domain/track/sceneryZones'
import { textureMaterialsForEnvironment, type GrassMaterial, type TexturePaint } from '@/domain/track/texturePaint'
import type { ZoneWorldBounds } from '@/domain/track/zoneCellIndex'

const ENVIRONMENTS = ['grass', 'cityscape', 'kids-room', 'desert'] as const
const APRON = { duel: 2, party: 4, radius: 112, density: 85 }
const HALF = .5

function choose<T>(options: readonly T[], random: () => number) {
  const item = options[Math.floor(random() * options.length)]
  if (!item) throw new Error('Missing party environment style.')
  return item
}

function paintIsland(lot: ZoneWorldBounds, material: GrassMaterial, paint: TexturePaint) {
  const stroke = new TextureStroke({ material, radius: APRON.radius, opacity: 1 }, paint)
  const { left, top, right, bottom } = lot
  for (const corner of [{ x: left, y: top }, { x: right, y: top }, { x: right, y: bottom },
    { x: left, y: bottom }, { x: left, y: top }]) {
    if (stroke.add(corner)) throw new Error('Party ground exceeds the texture budget.')
  }
  return stroke.preview() ?? paint
}

function fillSite(zones: ZoneCell[], lot: ZoneWorldBounds, apron: number, style: Pick<ZoneCell, 'kind' | 'seed'>) {
  const xCenter = (lot.left + lot.right) * HALF / ZONE_CELL_SIZE
  const yCenter = (lot.top + lot.bottom) * HALF / ZONE_CELL_SIZE
  const radius = (lot.right - lot.left + lot.bottom - lot.top) * HALF / ZONE_CELL_SIZE + apron
  for (let y = lot.top / ZONE_CELL_SIZE - apron; y < lot.bottom / ZONE_CELL_SIZE + apron; y++) {
    for (let x = lot.left / ZONE_CELL_SIZE - apron; x < lot.right / ZONE_CELL_SIZE + apron; x++) {
      if (Math.abs(x + HALF - xCenter) + Math.abs(y + HALF - yCenter) <= radius) {
        zones.push({ ...style, x, y, density: APRON.density })
      }
    }
  }
}

/** Use the ordinary track appearance projection for the active theme only. */
export function arenaAppearance(islands: readonly ZoneWorldBounds[], duel: boolean, random: () => number) {
  const environmentId = choose(ENVIRONMENTS, random)
  const kinds = zoneKindsForEnvironment(environmentId).filter(kind => kind !== 'spectators')
  const available = [...kinds]
  const materials = textureMaterialsForEnvironment(environmentId)
  const sceneryZones: ZoneCell[] = []
  let texturePaint: TexturePaint = []
  for (const lot of islands) {
    // Use each local scenery style once before any style repeats.
    if (!available.length) available.push(...kinds)
    const kind = choose(available, random)
    available.splice(available.indexOf(kind), 1)
    const seed = Math.floor(random() * (MAX_ZONE_SEED + 1))
    fillSite(sceneryZones, lot, duel ? APRON.duel : APRON.party, { kind, seed })
    texturePaint = paintIsland(lot, choose(materials, random).id, texturePaint)
  }
  const layer = { texturePaint, sceneryZones: sceneryZones.sort(compareZoneCells) }
  const key = appearanceLayerKey(environmentId)
  return key ? { environmentId, [key]: layer } : { environmentId, ...layer }
}
