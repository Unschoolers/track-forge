import type { AppSnapshot } from '@/application/appState'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { trackIssues, type TrackIssue } from '@/domain/track/trackValidation'

type Draft = Pick<AppSnapshot, 'currentTrack' | 'editor'>
type Result = { track: Draft['currentTrack']; path: RoadPath; issues: readonly TrackIssue[] }

// The chrome and scene consume the same immutable draft. Panning, zooming and
// cycling through problems must never trigger another geometry validation.
const results = new WeakMap<Draft['editor'], Result>()

export function editorIssues({ currentTrack: track, editor }: Draft, path: RoadPath): readonly TrackIssue[] {
  if (!track) return []
  const cached = results.get(editor)
  if (cached && cached.track === track && cached.path === path) return cached.issues
  const issues = trackIssues({
    ...track,
    points: editor.points,
    routeKind: editor.routeKind,
    splits: editor.splits,
    terrain: editor.terrain,
    trees: editor.trees,
    scenery: editor.scenery,
    start: editor.start ?? { ratio: 0, reversed: false },
    recoveryCheckpoints: editor.recoveryCheckpoints,
  }, path)
  results.set(editor, { track, path, issues })
  return issues
}
