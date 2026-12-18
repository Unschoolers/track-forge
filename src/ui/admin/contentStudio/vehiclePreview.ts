import type { StudioContent } from '@/domain/contentStudio/catalog'
import { VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { drawVehicleArtworkOnCanvas, resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { loadVehicleBitmapArt, SEASONAL_VEHICLE_ART, vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { button, createUiSurface, element } from '@/ui/dom'
import './vehiclePreview.css'

type Artwork = { image: HTMLImageElement; bounds: ReturnType<typeof vehicleBitmapBounds>; skin: VehicleSkinId | undefined }
async function loadArtwork(content: StudioContent): Promise<Artwork> {
  await loadVehicleBitmapArt()
  const skin = content.id in VEHICLE_SKINS ? content.id as VehicleSkinId : undefined
  let bounds = vehicleBitmapBounds(content.car)
  if (content.artwork.type === 'bundled') {
    if (!skin || VEHICLE_SKINS[skin].car !== content.car) throw new Error('No bundled artwork for this vehicle')
    const adapter = SEASONAL_VEHICLE_ART[skin]
    const image = adapter.bitmap()
    if (!image) throw new Error('Bundled artwork did not load')
    return { image, bounds: adapter.bounds(), skin }
  }
  const artwork = content.artwork
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image(); img.onload = () => resolve(img); img.onerror = () => reject(new Error('Could not decode uploaded artwork')); img.src = artwork.dataUrl
  })
  bounds = { ...bounds, y: -bounds.width * artwork.height / artwork.width / 2, height: bounds.width * artwork.height / artwork.width }
  return { image, bounds, skin }
}

/** Rendering-only studio preview, isolated from race state. */
export function createStudioVehiclePreview(content: StudioContent): HTMLElement {
  const root = createUiSurface('section', 'studio-vehicle-preview', 'dense')
  const canvas = element('canvas', 'studio-vehicle-preview__canvas')
  canvas.width = 640; canvas.height = 360
  canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${content.label} vehicle preview`)
  const trackHost = element('div', 'studio-vehicle-preview__track'); trackHost.hidden = true
  const status = element('p', 'studio-vehicle-preview__status', 'Loading vehicle artwork…')
  const controls = element('div', 'studio-vehicle-preview__controls')
  root.append(canvas, trackHost, controls, status)
  let mode: 'garage' | 'track-day' | 'track-night' = 'garage'
  let stopTrack: (() => void) | undefined, generation = 0, loading = false
  let artwork: Artwork | undefined
  let rotation = 0, braking = false, disposed = false, connected = false
  const paint = () => {
    const ctx = canvas.getContext('2d')
    if (!ctx || !artwork || mode !== 'garage') return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#182432'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    ctx.save(); ctx.translate(320, 180); ctx.rotate(rotation * Math.PI / 180); ctx.scale(6, 6)
    drawVehicleArtworkOnCanvas(ctx, content.car, braking, artwork.skin, { bitmap: artwork.image, bounds: artwork.bounds, lights: resolveVehicleLightAnchors(content.car, artwork.skin, content.lights) })
    ctx.restore()
  }
  function setMode(next: typeof mode) {
    mode = next
    for (const [name, control] of modeButtons) control.setAttribute('aria-pressed', String(name === mode))
    const onTrack = next !== 'garage'
    canvas.hidden = onTrack; trackHost.hidden = !onTrack
    if (!onTrack) { generation++; stopTrack?.(); stopTrack = undefined; paint(); return }
    if (stopTrack || loading || !artwork) return
    loading = true
    const current = ++generation
    status.textContent = 'Loading on-track preview…'
    const selectedArtwork = artwork
    void import('./trackPreview').then(({ createStudioTrackPreview }) => {
      if (disposed || current !== generation) return undefined
      return createStudioTrackPreview(trackHost, content, selectedArtwork, () => ({ night: mode === 'track-night', rotation, braking }))
    }).then(stop => {
      loading = false
      if (!stop || disposed || current !== generation) { stop?.(); if (!disposed && mode !== 'garage') setMode(mode) }
      else { stopTrack = stop; status.textContent = 'On-track preview uses game rendering without starting a race.' }
    }).catch(error => { loading = false; status.textContent = `Track preview unavailable: ${error instanceof Error ? error.message : String(error)}` })
  }
  const modeButtons = [
    ['garage', button('Garage', 'studio-garage', () => setMode('garage'), 'tf-menu-action')],
    ['track-day', button('On track · Day', 'studio-track-day', () => setMode('track-day'), 'tf-menu-action')],
    ['track-night', button('On track · Night', 'studio-track-night', () => setMode('track-night'), 'tf-menu-action')],
  ] as const
  for (const [name, control] of modeButtons) { control.setAttribute('aria-pressed', String(name === mode)); controls.append(control) }
  const brake = button('Braking: off', 'studio-brake', () => { braking = !braking; brake.textContent = `Braking: ${braking ? 'on' : 'off'}`; brake.setAttribute('aria-pressed', String(braking)); paint() }, 'tf-menu-action')
  brake.setAttribute('aria-pressed', 'false')
  const label = element('label', '', 'Vehicle rotation')
  const slider = element('input'); slider.type = 'range'; slider.min = '0'; slider.max = '360'; slider.value = '0'
  slider.addEventListener('input', () => { rotation = Number(slider.value); paint() }); label.append(slider)
  controls.append(label, brake)
  const observer = new MutationObserver(records => {
    if (root.isConnected || records.some(record => Array.from(record.addedNodes).some(node => node === root || node.contains(root)))) connected = true
    if (connected && !root.isConnected) { disposed = true; generation++; stopTrack?.(); observer.disconnect() }
  })
  observer.observe(document, { childList: true, subtree: true })
  void loadArtwork(content).then(result => {
    if (!disposed) { artwork = result; status.textContent = 'Select an on-track view to preview the game rendering.'; setMode(mode) }
  }).catch(error => { if (!disposed) status.textContent = `Preview unavailable: ${error instanceof Error ? error.message : String(error)}` })
  return root
}
