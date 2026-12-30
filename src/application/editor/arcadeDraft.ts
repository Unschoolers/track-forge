import type { AppSnapshot } from '@/application/appState'
import type { PlaygroundStore, SavedPlayground } from '@/application/ports/playgroundStore'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { normalizeTrackName } from '@/application/library/trackName'
import { createEditorState } from '@/domain/editor/editorState'
import { initialObjectives } from '@/domain/editor/arcadeObjectives'
import type { Track } from '@/domain/model'
import type { PlaygroundLevel, PlaygroundRules } from '@/domain/playground/model'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { clearSceneryCopy } from './editorUiReducer'

export interface ArcadeStorage {
  readonly arcadeStore?: (() => Promise<PlaygroundStore>) | undefined
  readonly cloud?: CloudProgressPort | undefined
  readonly geometry: TrackGeometryService
}

export function arcadeLayout(source: Track, fresh: Track, name: string): Track {
  const { creator: _creator, origin: _origin, creatorChallenge: _challenge, shortCode: _code, signedSource: _signed,
    signedChallengeSource: _reply, inboxChallengeOrigin: _sender, inboxCourse: _inbox, tags: _tags, ...layout } = source
  return { ...layout, id: fresh.id, name, createdAt: fresh.createdAt, updatedAt: fresh.updatedAt, origin: 'local' }
}

export function arcadeEditor(state: AppSnapshot, track: Track, objectives: PlaygroundRules): AppSnapshot {
  const editor = createEditorState(track.points, track.trees, track.start, track.terrain, track)
  const editorUi = clearSceneryCopy(state.editorUi)
  return { ...state, mode: 'editor', currentTrack: track, paused: false, cup: null, overlay: { type: 'none' },
    editor: { ...editor, objectives }, notice: null,
    editorUi: { ...editorUi, tool: 'draw', arcadeTool: undefined, selectedPoint: null, selectedCrossing: null, selectedScenery: null } }
}

export function arcadeCopy(state: AppSnapshot, fresh: Track, name: string, game: PlaygroundRules['kind']): PlaygroundLevel {
  const rules = state.editor.objectives?.kind === game ? state.editor.objectives : initialObjectives(game)
  return { track: arcadeLayout(state.currentTrack ?? fresh, fresh, name), rules }
}

async function upload(storage: ArcadeStorage, item: SavedPlayground, state: AppSnapshot): Promise<string> {
  const { preparePlayground } = await import('../playground/prepare')
  const rules = item.level.rules
  if (rules.kind === 'precision-jump' && rules.unplaced) return 'Saved locally. Place a target in Props before saving to Studio.'
  const check = preparePlayground(item.level, state.preferences, storage.geometry)
  if ('error' in check) return `Saved locally. ${check.error}`
  const api = await storage.cloud?.arcade?.()
  if (!api) throw new Error('Arcade Studio unavailable.')
  await api.stage(item)
  return 'Saved to Arcade Studio · Private draft'
}

/** Commit locally first. A failed upload must not force another copy or lose the changes. */
export async function saveArcadeDraft(storage: ArcadeStorage, state: AppSnapshot, level: PlaygroundLevel, previous?: SavedPlayground) {
  const named = normalizeTrackName(level.track.name)
  if (!named.ok) return { error: named.message }
  const name = previous?.name === level.track.name ? previous.name : named.name
  const snapshot = { ...level, track: { ...level.track, name } }
  let saved: SavedPlayground
  try {
    const store = await storage.arcadeStore?.()
    if (!store) throw new Error('Missing local storage.')
    saved = previous ? await store.update(previous, name, snapshot) : await store.create(name, snapshot)
  } catch (error) {
    console.warn('Local Arcade save failed.', error)
    return { error: 'Could not save this track. Your edits are still open. Try Save As.' }
  }
  try {
    return { saved, notice: await upload(storage, saved, state) }
  } catch (error) {
    console.warn('Arcade draft upload failed.', error)
    return { saved, notice: 'Saved on device. Studio update failed. Tap Save to retry.' }
  }
}
