import type { AppSnapshot } from '@/application/appState'
import type { Preferences } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import type { Track } from '@/domain/model'

export function createUiPreferences(overrides: Partial<Preferences> = {}): Preferences {
  return {
    car: 'blue',
    difficulty: 'normal',
    audioEnabled: true,
    hapticsEnabled: true,
    dynamicZoomEnabled: true,
    ...overrides,
  }
}

export function createAppSnapshot(currentTrack: Track | null, overrides: Partial<AppSnapshot> = {}): AppSnapshot {
  return {
    mode: 'home',
    paused: false,
    overlay: { type: 'none' },
    tracks: currentTrack ? [currentTrack] : [],
    currentTrack,
    editor: createEditorState(currentTrack?.points, currentTrack?.trees),
    preferences: createUiPreferences(),
    editorUi: {
      tool: 'draw',
      surface: 'street',
      structure: 'overpass',
      terrainBrush: { mode: 'raise', radius: 48 },
      grid: false,
      cameraRequest: null,
      selectedCrossing: null,
      selectedPoint: null,
    },
    scoresByTrack: {},
    notice: null,
    ...overrides,
  }
}
