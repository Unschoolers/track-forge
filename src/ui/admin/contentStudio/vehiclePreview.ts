import { factoryPaintId } from '@/domain/progression/paintColors'
import { vehiclePaintSource } from '@/presentation/vehiclePaintArt'
import { decodePaintImage, paintedImage, paintSelector } from './studioPaint'
import type { StudioContent, StudioLightAnchors } from '@/domain/contentStudio/catalog'
import { VEHICLE_SKINS, type BundledVehicleSkinId } from '@/domain/progression/vehicleSkins'
import { drawVehicleArtworkOnCanvas, resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { loadVehicleBitmapArt, SEASONAL_VEHICLE_ART, vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { button, createUiSurface, element } from '@/ui/dom'
import { bindLightAlignment } from './lightAlignment'
import { importStudioArtwork } from './artworkImport'
import './vehiclePreview.css'

type Artwork = { image: HTMLImageElement; bounds: ReturnType<typeof vehicleBitmapBounds>; skin: BundledVehicleSkinId | undefined }
async function loadArtwork(content: StudioContent): Promise<Artwork> {
  await loadVehicleBitmapArt()
  const skin = content.id in VEHICLE_SKINS ? content.id as BundledVehicleSkinId : undefined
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

/** Copy the original bundled image into portable, validated upload artwork. */
export async function copyBundledVehicleArtwork(content: StudioContent) {
  if (content.artwork.type !== 'bundled' || !(content.id in VEHICLE_SKINS)) throw new Error('No bundled artwork for this vehicle')
  const skin = content.id as BundledVehicleSkinId
  if (VEHICLE_SKINS[skin].car !== content.car) throw new Error('No bundled artwork for this vehicle')
  const { keyUrl, url } = SEASONAL_VEHICLE_ART[skin]
  const response = await fetch(keyUrl ?? url)
  if (!response.ok) throw new Error('Could not load bundled artwork')
  const blob = await response.blob()
  return importStudioArtwork(new File([blob], 'vehicle.webp', { type: blob.type }), { normalize: true, vehicle: true })
}

function vehicleProjection(bounds: Artwork['bounds'] | undefined, rotation: number, garage: boolean) {
  if (!garage || !bounds) return { x: 320, y: 180, scale: 6 * .88 }
  const angle = rotation * Math.PI / 180, cos = Math.cos(angle), sin = Math.sin(angle)
  const width = Math.abs(bounds.width * cos) + Math.abs(bounds.height * sin)
  const height = Math.abs(bounds.width * sin) + Math.abs(bounds.height * cos)
  const scale = Math.min(550 / width, 240 / height)
  const cx = bounds.x + bounds.width / 2, cy = bounds.y + bounds.height / 2
  return { x: 320 - scale * (cx * cos - cy * sin), y: 180 - scale * (cx * sin + cy * cos), scale }
}

function createPreviewElements(label: string) {
  const root = createUiSurface('section', 'studio-vehicle-preview', 'dense')
  const canvas = element('canvas', 'studio-vehicle-preview__canvas')
  canvas.width = 640; canvas.height = 360
  canvas.setAttribute('role', 'img'); canvas.setAttribute('aria-label', `${label} vehicle preview`)
  const trackHost = element('div', 'studio-vehicle-preview__track'); trackHost.hidden = true
  const overlay = element('canvas', 'studio-vehicle-preview__overlay'); overlay.width = 640; overlay.height = 360; overlay.hidden = true; overlay.tabIndex = 0; overlay.setAttribute('aria-label', 'Light alignment. Press 1 to 4 to select a lamp, then use arrow keys to move it.')
  const stage = element('div', 'studio-vehicle-preview__stage'); stage.append(canvas, trackHost, overlay)
  const status = element('p', 'studio-vehicle-preview__status', 'Loading vehicle artwork…')
  const controls = element('div', 'studio-vehicle-preview__controls')
  const modes = element('div', 'studio-vehicle-preview__modes')
  const actions = element('div', 'studio-vehicle-preview__actions')
  const instructions = element('p', 'studio-vehicle-preview__instructions', 'Drag the yellow (front) and red (rear) markers.')
  instructions.hidden = true
  root.append(stage, controls, status)
  return { root, canvas, trackHost, overlay, status, controls, modes, actions, instructions }
}

/** Rendering-only studio preview, isolated from race state. */
export function createStudioVehiclePreview(initial: StudioContent, options?: { onLightsChange?: (lights: StudioLightAnchors) => void }): HTMLElement & { update(content: StudioContent): void; dispose(): void } {
  let content = initial
  const { root, canvas, trackHost, overlay, status, controls, modes, actions, instructions } = createPreviewElements(content.label)
  let mode: 'garage' | 'track-day' | 'track-night' = 'garage'
  let stopTrack: (() => void) | undefined, generation = 0, loading = false
  let artwork: Artwork | undefined
  let rotation = 0, braking = false, disposed = false, connected = false, aligning = false, mirrored = true
  const projection = () => vehicleProjection(artwork?.bounds, rotation, mode === 'garage')
  const paint = () => {
    const ctx = canvas.getContext('2d')
    if (!ctx || !artwork || mode !== 'garage') return
    ctx.clearRect(0, 0, canvas.width, canvas.height)
    ctx.fillStyle = '#182432'; ctx.fillRect(0, 0, canvas.width, canvas.height)
    const view = projection()
    ctx.save(); ctx.translate(view.x, view.y); ctx.rotate(rotation * Math.PI / 180); ctx.shadowColor = '#000b'; ctx.shadowBlur = 4; ctx.shadowOffsetY = 5; ctx.scale(view.scale, view.scale)
    drawVehicleArtworkOnCanvas(ctx, content.car, braking, artwork.skin, { bitmap: artwork.image, bounds: artwork.bounds, lights: resolveVehicleLightAnchors(content.car, artwork.skin, content.lights) })
    ctx.restore()
    paintMarkers()
  }
  function setMode(next: typeof mode) {
    mode = next
    for (const [name, control] of modeButtons) control.setAttribute('aria-pressed', String(name === mode))
    const onTrack = next !== 'garage'
    canvas.hidden = onTrack; trackHost.hidden = !onTrack; paintMarkers()
    if (!onTrack) { generation++; stopTrack?.(); stopTrack = undefined; if (artwork) status.textContent = ''; paint(); return }
    if (stopTrack || loading || !artwork) return
    loading = true
    const current = ++generation
    status.textContent = 'Loading on-track preview…'
    const selectedArtwork = artwork
    void import('./trackPreview').then(({ createStudioTrackPreview }) => {
      if (disposed || current !== generation) return undefined
      return createStudioTrackPreview(trackHost, content, selectedArtwork, () => ({ night: mode === 'track-night', rotation, braking, lights: content.lights }))
    }).then(stop => {
      loading = false
      if (!stop || disposed || current !== generation) { stop?.(); if (!disposed && mode !== 'garage') setMode(mode) }
      else { stopTrack = stop; status.textContent = '' }
    }).catch(error => {
      loading = false
      if (!disposed && current === generation) status.textContent = `Track preview unavailable: ${error instanceof Error ? error.message : String(error)}`
      else if (!disposed && mode !== 'garage') setMode(mode)
    })
  }
  const modeButtons = previewModes(modes, controls, setMode)
  const brake = button('Braking: off', 'studio-brake', () => { braking = !braking; brake.textContent = `Braking: ${braking ? 'on' : 'off'}`; brake.setAttribute('aria-pressed', String(braking)); paint() }, 'tf-menu-action')
  brake.setAttribute('aria-pressed', 'false')
  const label = element('label', '', 'Vehicle rotation')
  const slider = element('input'); slider.type = 'range'; slider.min = '0'; slider.max = '360'; slider.value = '0'
  slider.addEventListener('input', () => { rotation = Number(slider.value); paint(); paintMarkers() }); label.append(slider)
  controls.append(label); actions.append(brake)
  const align = button('Align lights', 'studio-align-lights', () => { aligning = !aligning; align.setAttribute('aria-pressed', String(aligning)); overlay.hidden = !aligning; mirror.hidden = !aligning; instructions.hidden = !aligning; paintMarkers() }, 'tf-menu-action')
  align.setAttribute('aria-pressed', 'false')
  const mirror = button('Mirror: on', 'studio-mirror-lights', () => { mirrored = !mirrored; mirror.textContent = `Mirror: ${mirrored ? 'on' : 'off'}`; mirror.setAttribute('aria-pressed', String(mirrored)) }, 'tf-menu-action')
  mirror.setAttribute('aria-pressed', 'true'); mirror.hidden = true; actions.append(align, mirror); controls.append(actions, instructions)
  const paintMarkers = bindLightAlignment({ overlay, getContent: () => content, getSkin: () => artwork?.skin,
    getRotation: () => rotation, getProjection: projection, isAligning: () => aligning,
    hasArtwork: () => Boolean(artwork), isMirrored: () => mirrored,
    onChange: lights => { content = { ...content, lights }; options?.onLightsChange?.(lights); paint() },
  })
  const observer = new MutationObserver(records => {
    if (root.isConnected || records.some(record => Array.from(record.addedNodes).some(node => node === root || node.contains(root)))) connected = true
    if (connected && !root.isConnected) dispose()
  })
  observer.observe(document, { childList: true, subtree: true })
  function restart() {
    if (disposed) return
    generation++
    stopTrack?.()
    stopTrack = undefined
    setMode(mode)
  }
  void loadArtwork(content).then(result => setupPaint(result, content, modes, status, restart)).then(result => {
    if (!disposed) { artwork = result; status.textContent = ''; setMode(mode) }
  }).catch(error => { if (!disposed) status.textContent = `Preview unavailable: ${error instanceof Error ? error.message : String(error)}` })
  const preview = root as HTMLElement & { update(content: StudioContent): void; dispose(): void }
  preview.update = next => { content = next; canvas.setAttribute('aria-label', `${content.label} vehicle preview`); paint(); paintMarkers() }
  function dispose() { if (disposed) return; disposed = true; generation++; stopTrack?.(); stopTrack = undefined; observer.disconnect() }
  preview.dispose = dispose
  return preview
}

async function setupPaint(result: Artwork, content: StudioContent, modes: HTMLElement, status: HTMLElement, restart: () => void) {
  const bundled = vehiclePaintSource(result.image)
  const upload = content.artwork.type === 'upload' && content.artwork.paintMask
  const mask = upload ? await decodePaintImage(upload) : bundled?.mask
  if (!mask) return result
  const source = bundled?.source ?? result.image
  const factoryPaint = factoryPaintId(content.car)
  if (upload) result.image = await paintedImage(source, content.car, mask, factoryPaint)
  let revision = 0
  const factory = result.image
  const selector = paintSelector(bundled ? 'factory' : factoryPaint, choice => {
    const current = ++revision
    const next = choice === 'factory' ? Promise.resolve(factory) : paintedImage(source, content.car, mask, choice)
    void next.then(image => {
      if (current !== revision) return
      result.image = image
      restart()
    }).catch(error => { if (current === revision) status.textContent = String(error) })
  })
  modes.after(selector)
  return result
}

function previewModes(modes: HTMLElement, controls: HTMLElement, setMode: (mode: 'garage' | 'track-day' | 'track-night') => void) {
  const modeButtons = [
    ['garage', button('Garage', 'studio-garage', () => setMode('garage'), 'tf-menu-action')],
    ['track-day', button('Day', 'studio-track-day', () => setMode('track-day'), 'tf-menu-action')],
    ['track-night', button('Night', 'studio-track-night', () => setMode('track-night'), 'tf-menu-action')],
  ] as const
  for (const [name, control] of modeButtons) { control.setAttribute('aria-pressed', String(name === 'garage')); modes.append(control) }
  modeButtons[1][1].setAttribute('aria-label', 'On track · Day'); modeButtons[2][1].setAttribute('aria-label', 'On track · Night')
  controls.append(modes)
  return modeButtons
}
