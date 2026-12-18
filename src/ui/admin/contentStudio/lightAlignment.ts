import type { StudioContent, StudioLightAnchors } from '@/domain/contentStudio/catalog'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'

export function nearestLightMarker<T extends { x: number; y: number }>(markers: readonly T[], point: { x: number; y: number }, size: { width: number; height: number }, touch: boolean): T | undefined {
  const threshold = touch ? 22 : 14
  let best: T | undefined, distance = threshold
  for (const marker of markers) {
    const candidate = Math.hypot((marker.x - point.x) * size.width / 640, (marker.y - point.y) * size.height / 360)
    if (candidate < distance) { best = marker; distance = candidate }
  }
  return best
}

export function bindLightAlignment({ overlay, getContent, getSkin, getRotation, getProjection, isAligning, hasArtwork, isMirrored, onChange }: {
  overlay: HTMLCanvasElement; getContent: () => StudioContent; getSkin: () => VehicleSkinId | undefined
  getRotation: () => number; getProjection: () => { x: number; y: number; scale: number }
  isAligning: () => boolean; hasArtwork: () => boolean; isMirrored: () => boolean
  onChange: (lights: StudioLightAnchors) => void
}): () => void {
  function positions() {
    const anchors = resolveVehicleLightAnchors(getContent().car, getSkin(), getContent().lights)
    const angle = getRotation() * Math.PI / 180, { x, y, scale } = getProjection()
    return (['headlights', 'taillights'] as const).flatMap(group => anchors[group].map((point, index) => ({ group, index, x: x + scale * (point.x * Math.cos(angle) - point.y * Math.sin(angle)), y: y + scale * (point.x * Math.sin(angle) + point.y * Math.cos(angle)) })))
  }
  function paintMarkers() {
    const ctx = overlay.getContext('2d'); if (!ctx) return
    ctx.clearRect(0, 0, 640, 360); if (!isAligning() || !hasArtwork()) return
    for (const marker of positions()) { ctx.beginPath(); ctx.arc(marker.x, marker.y, 9, 0, Math.PI * 2); ctx.fillStyle = marker.group === 'headlights' ? '#ffe769' : '#ff5050'; ctx.fill(); ctx.lineWidth = 2; ctx.strokeStyle = '#111'; ctx.stroke() }
  }
  function pointer(event: PointerEvent) {
    const rect = overlay.getBoundingClientRect(), x = (event.clientX - rect.left) * 640 / rect.width, y = (event.clientY - rect.top) * 360 / rect.height
    if (event.type === 'pointerdown') { dragging = nearestLightMarker(positions(), { x, y }, rect, event.pointerType === 'touch' || event.pointerType === 'pen'); if (dragging) overlay.setPointerCapture(event.pointerId); return }
    if (!dragging) return
    if (event.type === 'pointerup' || event.type === 'pointercancel') { dragging = undefined; return }
    const angle = getRotation() * Math.PI / 180, view = getProjection(), dx = (x - view.x) / view.scale, dy = (y - view.y) / view.scale
    const clamp = (value: number) => Math.max(-128, Math.min(128, Math.round(value * 10) / 10))
    const point = { x: clamp(dx * Math.cos(angle) + dy * Math.sin(angle)), y: clamp(-dx * Math.sin(angle) + dy * Math.cos(angle)) }
    const old = resolveVehicleLightAnchors(getContent().car, getSkin(), getContent().lights)
    const pair: [{ x: number; y: number }, { x: number; y: number }] = [{ ...old[dragging.group][0] }, { ...old[dragging.group][1] }]
    pair[dragging.index] = point; if (isMirrored()) pair[1 - dragging.index] = { x: point.x, y: -point.y }
    const lights = { headlights: old.headlights, taillights: old.taillights, [dragging.group]: pair }
    onChange(lights); paintMarkers()
  }
  let selected = 0
  let dragging: { group: 'headlights' | 'taillights'; index: number } | undefined
  overlay.addEventListener('keydown', event => {
    if (/^[1-4]$/.test(event.key)) { selected = Number(event.key) - 1; event.preventDefault(); return }
    const delta = event.shiftKey ? 1 : .1
    const offsets: Record<string, [number, number]> = { ArrowLeft: [-delta, 0], ArrowRight: [delta, 0], ArrowUp: [0, -delta], ArrowDown: [0, delta] }
    const offset = offsets[event.key]; if (!offset) return
    event.preventDefault()
    const group = selected < 2 ? 'headlights' : 'taillights', index: 0 | 1 = selected % 2 === 0 ? 0 : 1
    const old = resolveVehicleLightAnchors(getContent().car, getSkin(), getContent().lights)
    const pair: [{ x: number; y: number }, { x: number; y: number }] = [{ ...old[group][0] }, { ...old[group][1] }]
    const clamp = (value: number) => Math.max(-128, Math.min(128, Math.round(value * 10) / 10))
    pair[index] = { x: clamp(pair[index].x + offset[0]), y: clamp(pair[index].y + offset[1]) }
    if (isMirrored()) pair[1 - index] = { x: pair[index].x, y: -pair[index].y }
    const lights = { headlights: old.headlights, taillights: old.taillights, [group]: pair }
    onChange(lights); paintMarkers()
  })
  for (const name of ['pointerdown', 'pointermove', 'pointerup', 'pointercancel'] as const) overlay.addEventListener(name, pointer)
  return paintMarkers
}
