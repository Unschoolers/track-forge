import type { RaceSessionSnapshot } from '@/application/race/raceSession'
import type { AppSnapshot } from '@/application/appState'
import { editorTestDriveSpawn, type EditorTestDriveSpawn } from '@/application/race/editorTestDrive'
import { raceShopAppearance } from '@/application/race/raceShopAppearance'
import { ROAD_GEOMETRY, TAU } from '@/domain/config'
import type { Vector2 } from '@/domain/model'
import { nearestPathPoint } from '@/domain/track/pathBuilder'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { driveMarkerScale } from '@/presentation/editorDriveScale'
import { drawVehicleArtworkOnCanvas, VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { getVehicleBodyBitmap, vehicleSkinBounds } from '@/presentation/vehicleBitmapArt'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { element } from '@/ui/dom'

type Camera = Vector2 & { readonly zoom: number }
interface Placement {
  readonly screen: HTMLElement
  readonly drive: HTMLButtonElement
  readonly geometry: TrackGeometry
  readonly state: AppSnapshot
  readonly camera: () => Camera | null
  readonly aim: (active: boolean) => void
  readonly start: (index: number) => void
}

const DRAG_SLOP = 9
const TOUCH_SNAP = 17
const MARKER_SIZE = 92
const PIXEL_SCALE = 2
const HALF = .5
const DIRECTION = { radius: 31, gap: .48, root: 30, tip: 40, halfWidth: 10 }

/** Offset from viewport center in logical pixels. */
export function driveTarget(geometry: TrackGeometry, camera: Camera, offset: Vector2): EditorTestDriveSpawn | null {
  const point = { x: camera.x + offset.x / camera.zoom, y: camera.y + offset.y / camera.zoom }
  const nearest = nearestPathPoint(geometry.path, point)
  if (!nearest || nearest.distance > ROAD_GEOMETRY.edgeWidth * HALF + TOUCH_SNAP / camera.zoom) return null
  return editorTestDriveSpawn(geometry, nearest.index)
}

// Paint once per drag. Pointer movement only translates and rotates this artwork.
function driveMarker(state: AppSnapshot, zoom: number): HTMLCanvasElement {
  const scale = driveMarkerScale(zoom)
  const marker = element('canvas', 'drive-placement')
  marker.dataset.drivePreview = ''
  marker.setAttribute('aria-hidden', 'true')
  const size = MARKER_SIZE * scale.ring
  marker.style.width = marker.style.height = `${size}px`
  marker.width = marker.height = Math.ceil(size * PIXEL_SCALE)
  const ctx = marker.getContext('2d')
  if (!ctx) throw new Error('Unable to draw the test drive marker')
  const pixels = marker.width / MARKER_SIZE
  ctx.scale(pixels, pixels)
  ctx.translate(MARKER_SIZE * HALF, MARKER_SIZE * HALF)
  ctx.shadowBlur = 6
  ctx.shadowColor = '#12131c'
  ctx.strokeStyle = '#fff'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  const { radius, gap, root, tip, halfWidth } = DIRECTION
  ctx.arc(0, 0, radius, gap, TAU - gap)
  ctx.stroke()
  ctx.lineWidth = 5
  ctx.lineJoin = 'round'
  ctx.strokeStyle = '#ff952d'
  ctx.beginPath()
  ctx.moveTo(root, -halfWidth)
  ctx.lineTo(tip, 0)
  ctx.lineTo(root, halfWidth)
  ctx.stroke()
  const car = state.preferences.car
  const appearance = raceShopAppearance(state, car)
  const { skin, paint, finish } = appearance
  const source = getVehicleBodyBitmap(car, skin)
  const bitmap = source && (paint !== 'factory' || finish !== 'matte')
    ? createPaintedVehicleBitmap(source, appearance, { night: state.currentTrack?.lighting === 'night' }) : undefined
  const bounds = vehicleSkinBounds(car, skin)
  const bodyScale = VEHICLE_VISUAL_SCALE * scale.car
  ctx.scale(bodyScale, bodyScale)
  drawVehicleArtworkOnCanvas(ctx, car, false, skin, bitmap ? { bitmap, bounds } : undefined)
  return marker
}

function showTarget(marker: HTMLCanvasElement, spawn: EditorTestDriveSpawn, camera: Camera): void {
  const x = (spawn.x - camera.x) * camera.zoom
  const y = (spawn.y - camera.y) * camera.zoom
  marker.style.transform = `translate(${x}px, ${y}px) translate(-50%, -50%) rotate(${spawn.angle}rad)`
  marker.dataset.startIndex = String(spawn.index)
  marker.dataset.worldX = String(spawn.x)
  marker.dataset.worldY = String(spawn.y)
  marker.dataset.angle = String(spawn.angle)
  marker.hidden = false
}

// Phaser can spend a frame or more loading light maps. Carry the marker
// across the HUD change only while the editor canvas is still visible.
export function holdDriveMarker(screen: HTMLElement, state: AppSnapshot, race: RaceSessionSnapshot, camera: Placement['camera']): void {
  const view = camera()
  const player = race.state?.vehicles.find(vehicle => vehicle.player)
  if (!view || !player) return
  const marker = driveMarker(state, view.zoom)
  showTarget(marker, { ...player, index: player.pathIndex }, view)
  screen.append(marker)
  const release = () => {
    if (!marker.isConnected || !camera()) marker.remove()
    else requestAnimationFrame(release)
  }
  requestAnimationFrame(release)
}

function placementAt(event: PointerEvent, context: Placement, camera: Camera, bounds: DOMRect): EditorTestDriveSpawn | null {
  const x = event.clientX - bounds.left
  const y = event.clientY - bounds.top
  if (x < 0 || y < 0 || x >= bounds.width || y >= bounds.height) return null
  if (document.elementFromPoint(event.clientX, event.clientY)?.closest('button,summary,select,input')) return null
  return driveTarget(context.geometry, camera, { x: x - bounds.width * HALF, y: y - bounds.height * HALF })
}

export function bindDrivePlacement(context: Placement): void {
  const { drive, screen } = context
  const status = screen.querySelector<HTMLElement>('.status-pill:not(.editor-issue)')
  const initialText = status?.textContent
  let down: PointerEvent | undefined
  let marker: HTMLCanvasElement | undefined
  let dragged = false
  function reset() {
    if (dragged) context.aim(false)
    down = undefined
    marker?.remove()
    marker = undefined
    if (status && initialText) status.textContent = initialText
    delete screen.dataset.placingDrive
  }
  const aimText = context.geometry.path.closed ? 'Move onto a clear stretch of road' : 'Choose a stretch well before the finish'
  function hint(ready: boolean) {
    const mode = ready ? 'ready' : 'aim'
    if (screen.dataset.placingDrive !== mode) {
      screen.dataset.placingDrive = mode
      if (status) status.textContent = ready ? 'Release to drive from here' : aimText
    }
  }
  function beginsDrag(event: PointerEvent, origin: PointerEvent) {
    if (dragged) return true
    if (Math.hypot(event.clientX - origin.clientX, event.clientY - origin.clientY) < DRAG_SLOP) return false
    dragged = true
    context.aim(true)
    return true
  }
  function preview(event: PointerEvent) {
    if (!down || event.pointerId !== down.pointerId) return null
    if (!beginsDrag(event, down)) return null
    const camera = context.camera()
    if (!camera) return null
    const bounds = screen.getBoundingClientRect()
    const spawn = placementAt(event, context, camera, bounds)
    hint(Boolean(spawn))
    if (spawn) {
      if (!marker) {
        marker = driveMarker(context.state, camera.zoom)
        screen.append(marker)
      }
      showTarget(marker, spawn, camera)
    } else if (marker) marker.hidden = true
    return spawn
  }
  drive.addEventListener('pointerdown', event => {
    if (!event.isPrimary || event.button !== 0 || down) return
    dragged = false
    down = event
    drive.setPointerCapture(event.pointerId)
  })
  drive.addEventListener('pointermove', preview)
  drive.addEventListener('pointerup', event => {
    if (event.pointerId !== down?.pointerId) return
    const selected = preview(event)
    reset()
    if (selected) context.start(selected.index)
  })
  const cancel = (event: PointerEvent) => {
    if (event.pointerId === down?.pointerId) reset()
  }
  drive.addEventListener('pointercancel', cancel)
  drive.addEventListener('lostpointercapture', cancel)
  drive.addEventListener('click', event => {
    if (dragged && event.detail !== 0) event.stopImmediatePropagation()
  }, true)
}
