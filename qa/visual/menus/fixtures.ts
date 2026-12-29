import type { AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'

export const previewTime = Date.parse('2026-12-29T18:00:00Z')
export const noop = (): void => undefined

const cleanup = new WeakMap<HTMLElement, () => void>()
export function onDispose(element: HTMLElement, dispose: () => void): HTMLElement {
  cleanup.set(element, dispose)
  return element
}

export function disposeMenu(element: HTMLElement): void {
  cleanup.get(element)?.()
  cleanup.delete(element)
}

const environments: readonly TrackEnvironmentId[] = ['cityscape', 'grass', 'desert', 'kids-room']
const names = [
  'Meadow Sprint', 'Winding Sands', 'Toybox Circuit', 'Night Shift', 'Cloverleaf',
  'Copper Canyon', 'Building Blocks', 'North Atlantic Expressway', 'The Pines', 'Mirage', 'Slot Car Derby',
  'Downtown', 'Highland Run', 'Oasis', 'Pillow Fort', 'West End', 'Green Valley', 'Mesa', 'Overtime',
]
function previewTrack(name: string, index: number) {
  return {
    ...createStarterTrack(asTrackId(`preview-${index}`), names.length + 1 - index),
    name, environmentId: environments[index % environments.length] ?? 'grass',
    creator: { id: 'preview-driver', name: 'Racing Finch' },
  }
}
export const track = previewTrack('Harbor District', 0)
const tracks = [track, ...names.map((name, index) => previewTrack(name, index + 1))]

export function menuState(): AppSnapshot {
  return {
    mode: 'home', paused: false, overlay: { type: 'none' }, tracks, currentTrack: track,
    raceAgainTrackName: track.name, raceAgainTrackId: track.id,
    editor: createEditorState(track.points, track.trees),
    editorUi: {
      tool: 'draw', surface: 'street', structure: 'overpass', terrainBrush: { mode: 'raise', radius: 48 },
      grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
    },
    preferences: {
      car: 'blue', difficulty: 'normal', displayName: 'Racing Finch', graphicsQuality: 'medium',
      audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
    },
    scoresByTrack: {}, notice: null,
  }
}

export function activate(overlay: HTMLElement, action: string): HTMLElement {
  const control = overlay.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  if (!control || control.disabled) throw new Error(`Menu preview could not activate ${action}`)
  control.click()
  return overlay
}
