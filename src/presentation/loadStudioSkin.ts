import type { StudioSkinOwnership } from '@/domain/progression/vehicleOwnership'
import { decodeStudioContent } from '@/domain/contentStudio/catalog'
import { isStudioSkinId, parseStudioSkinId, registerStudioSkin, type StudioSkinId, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'

const artwork = new Map<StudioSkinId, Promise<void>>()

async function fetchStudioSkin(id: StudioSkinId) {
  const ref = parseStudioSkinId(id)
  const response = await fetch(`${TRACKFORGE_API_BASE}/trackforge/vehicle-art?skin=${encodeURIComponent(id)}`, { signal: AbortSignal.timeout(15000) })
  if (!response.ok) throw new Error(`Vehicle artwork unavailable (${response.status})`)
  const content = decodeStudioContent(await response.json())
  if (!ref || content.kind !== 'vehicle-skin' || content.id !== ref.id || content.car !== ref.car || content.artwork.type !== 'upload')
    throw new Error('Unexpected vehicle artwork')
  const { registerStudioVehicleArt } = await import('@/presentation/vehicleBitmapArt')
  await registerStudioVehicleArt(id, content)
  registerStudioSkin(id, content.label)
}

/** Coalesce concurrent previews and equipment loads. Allow retry after a failed request. */
export function loadStudioSkin(id: VehicleSkinId): Promise<void> {
  if (!isStudioSkinId(id)) return Promise.resolve()
  const cached = artwork.get(id)
  if (cached !== undefined) return cached
  const pending = fetchStudioSkin(id).catch(error => {
    artwork.delete(id)
    throw error
  })
  artwork.set(id, pending)
  return pending
}

let previous: StudioSkinOwnership | undefined
export function preloadEquippedSkins(skins?: StudioSkinOwnership) {
  if (skins === previous) return
  previous = skins
  if (!skins) return
  for (const [id, state] of Object.entries(skins)) {
    if (state !== 'equipped' || !isStudioSkinId(id)) continue
    void loadStudioSkin(id).catch(error => console.warn('Could not preload equipped vehicle artwork.', error))
  }
}
