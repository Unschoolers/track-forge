import { clamp } from '@/domain/geometry/math'
import type { Vector2 } from '@/domain/model'
import type { EditorCamera } from './editorCamera'
import type { Preferences } from '@/application/ports/storage'
import { driveStartZoom } from '@/presentation/editorDriveScale'
import { smoothstep } from './raceCamera'

const APPROACH_END = .88

export function allowDriveApproach(preferences: Pick<Preferences, 'dynamicZoomEnabled' | 'comfortCameraEnabled'> | undefined, reducedMotion: boolean): boolean {
  return preferences?.dynamicZoomEnabled === true && !preferences.comfortCameraEnabled && !reducedMotion
}

/** Interpolate the car's screen position rather than the world center. This
 * keeps it in frame even for a half turn from a start near a screen edge. */
export function driveApproach(editor: EditorCamera, player: Vector2, target: EditorCamera, rotation: number, fraction: number) {
  const turn = Math.atan2(Math.sin(rotation), Math.cos(rotation))
  const progress = clamp(fraction / APPROACH_END, 0, 1)
  const eased = smoothstep(progress)
  const startZoom = driveStartZoom(editor.zoom)
  const zoom = startZoom + (target.zoom - startZoom) * eased
  const angle = turn * eased
  const source = (1 - eased) * editor.zoom
  const dx = player.x - target.x
  const dy = player.y - target.y
  const targetX = Math.cos(turn) * dx - Math.sin(turn) * dy
  const targetY = Math.sin(turn) * dx + Math.cos(turn) * dy
  const screenX = (player.x - editor.x) * source + targetX * target.zoom * eased
  const screenY = (player.y - editor.y) * source + targetY * target.zoom * eased
  return {
    x: player.x - (Math.cos(angle) * screenX + Math.sin(angle) * screenY) / zoom,
    y: player.y - (Math.cos(angle) * screenY - Math.sin(angle) * screenX) / zoom,
    zoom, rotation: angle,
  }
}
