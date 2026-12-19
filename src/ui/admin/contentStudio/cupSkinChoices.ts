import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { BUNDLED_SKIN_IDS, isCupSkin, parseStudioSkinId, studioSkinId, vehicleSkinDefinition, VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { element } from '@/ui/dom'
import type { RacerClient } from './racerClient'

export type SkinChoice = Pick<StudioSummary, 'id' | 'car' | 'label'>
const REVISION_PREFIX = 8
const bundled: SkinChoice[] = BUNDLED_SKIN_IDS.filter(isCupSkin).map(id => ({ id, ...VEHICLE_SKINS[id] }))

export function cupSkinLabel(id: string, choices: readonly SkinChoice[] = bundled): string {
  const selected = choices.find(item => item.id === id)
  if (selected) return selected.label
  const ref = parseStudioSkinId(id)
  return ref ? `${vehicleSkinDefinition(studioSkinId(ref.id, ref.revision)).label} · ${ref.revision.slice(0, REVISION_PREFIX)}` : id
}

export function createCupSkinChoices(client?: Partial<Pick<RacerClient, 'listAssets'>>) {
  let choices = bundled
  let generation = 0
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  status.hidden = true
  async function refresh() {
    if (!client?.listAssets) return
    const token = ++generation
    try {
      const assets = await client.listAssets('vehicle-skin')
      if (generation !== token) return
      const published = assets.filter(item => item.kind === 'vehicle-skin' && item.state === 'published' && !Object.hasOwn(VEHICLE_SKINS, item.id))
      choices = [...bundled, ...published.map(({ id, car, label, revision }) => ({
        id: studioSkinId(id, revision), car, label: `${label} · ${revision.slice(0, REVISION_PREFIX)}`,
      }))]
      status.hidden = true
    } catch (error) {
      if (generation !== token) return
      choices = bundled
      status.hidden = false
      status.textContent = `Could not load published skins. ${error instanceof Error ? error.message : 'Refresh Cup Studio to retry.'}`
    }
  }
  return { status, refresh, forCar: (car: string) => choices.filter(item => item.car === car), label: (id: string) => cupSkinLabel(id, choices) }
}
export type CupSkinChoices = ReturnType<typeof createCupSkinChoices>
