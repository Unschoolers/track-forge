import type { AppSnapshot } from '@/application/appState'
import { editorIssues, openStrokeHint } from '@/application/editor/editorIssues'
import { EDITOR_LIMITS, type EditorTool } from '@/domain/editor/editorGeometry'
import type { Vector2 } from '@/domain/model'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackIssue } from '@/domain/track/trackValidation'

type DraftState = Pick<AppSnapshot, 'currentTrack' | 'editor'>
const MAX_DRAFT_TIPS = 3

export interface DraftTip {
  readonly title: string
  readonly detail?: string
  readonly position?: Vector2
  readonly issueIndex?: number
  readonly tool?: EditorTool
}

function moreRoad(state: DraftState, path: TrackGeometry['path']): DraftTip {
  const { minimumTrackLength, minimumPoints } = EDITOR_LIMITS
  const short = path.totalLength < minimumTrackLength
  const fewPoints = state.editor.routeKind === 'circuit' && state.editor.points.length < minimumPoints
  const detail = [
    short ? `${Math.floor(path.totalLength)} of ${minimumTrackLength} world units drawn.` : '',
    fewPoints ? `A circuit needs at least ${minimumPoints} points.` : '',
    openStrokeHint(state.editor, path),
  ].filter(Boolean).join(' ')
  return { title: 'Add more road', detail, tool: 'draw' }
}

function closeCircuit(state: DraftState, issueIndex: number): DraftTip {
  const last = state.editor.points.at(-1)
  const alternative = state.editor.objectives ? '' : ' or choose point-to-point'
  return {
    title: 'Close the circuit',
    detail: `Move the end within ${EDITOR_LIMITS.closeDistance} world units of the start${alternative}.`,
    ...(last ? { position: { x: last.x, y: last.y } } : {}),
    issueIndex,
  }
}

// Keep the validator's exact directions and original camera indices for every marked problem.
function issueTip(issue: TrackIssue, issueIndex: number): DraftTip {
  if (issue.message === 'Incomplete track · Add a checkpoint in the editor') {
    return { title: 'Add a checkpoint', detail: 'Place it on a clear stretch of road away from the start and finish.', tool: 'checkpoint' }
  }
  return { title: issue.message, issueIndex, ...(issue.position && { position: issue.position }) }
}

/** Use the current compiled path, including edits that have not yet been saved. */
export function draftGuidance(state: DraftState, { path }: TrackGeometry): readonly DraftTip[] {
  if (!state.editor.points.length) {
    const detail = state.editor.routeKind === 'point-to-point'
      ? 'Draw from the start to a separate finish.' : 'Draw a loop back to the start.'
    return [{ title: 'Draw your road', detail, tool: 'draw' }]
  }
  const tips: DraftTip[] = []
  for (const [index, issue] of editorIssues(state, path).entries()) {
    switch (issue.message) {
      case 'Add more road to complete the circuit':
      case 'Add more road to complete the route':
      case 'Extend the road to make it race ready':
        tips.unshift(moreRoad(state, path))
        break
      case 'Close the circuit to make it race ready':
        tips.push(closeCircuit(state, index))
        break
      default:
        tips.push(issueTip(issue, index))
    }
  }
  return tips.slice(0, MAX_DRAFT_TIPS)
}
