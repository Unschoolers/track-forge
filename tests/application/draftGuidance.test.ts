import { describe, expect, it } from 'vitest'
import { draftGuidance } from '@/application/editor/draftGuidance'
import { createEditorState } from '@/domain/editor/editorState'
import { asTrackId, type Track } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'

const geometry = new TrackGeometryService()
const completeTrack = createStarterTrack(asTrackId('guidance'), 1)
const completeState = { currentTrack: completeTrack, editor: createEditorState(
  completeTrack.points, completeTrack.trees, completeTrack.start, completeTrack.terrain, completeTrack,
) }

describe('draft guidance', () => {
  it('starts an empty draft with a draw tip', () => {
    const tips = draftGuidance({ currentTrack: null, editor: createEditorState() }, geometry.get(completeTrack))
    expect(tips).toEqual([expect.objectContaining({ title: 'Draw your road', tool: 'draw' })])
  })

  it('guides a new point-to-point draft toward a separate finish', () => {
    const editor = { ...createEditorState(), routeKind: 'point-to-point' as const }
    const tips = draftGuidance({ currentTrack: null, editor }, geometry.get(completeTrack))
    expect(tips[0]?.detail).toContain('separate finish')
  })

  it('explains the circuit snap distance for an open circuit', () => {
    const points = completeTrack.points.slice(0, 28)
    const track = { ...completeTrack, points }
    const state = { currentTrack: track, editor: createEditorState(points, [], track.start, track.terrain, track) }
    const tip = draftGuidance(state, geometry.get(track))[0]
    expect(tip?.title).toBe('Close the circuit')
    expect(tip?.detail).toContain('74 world units')
    expect(tip?.detail).toContain('choose point-to-point')
    const objectives = { kind: 'coin-rush' as const, coins: [] }
    const legacy = draftGuidance({ ...state, editor: { ...state.editor, objectives } }, geometry.get(track))
    expect(legacy[0]?.detail).toBe('Move the end within 74 world units of the start.')
    expect(tip?.position).toEqual({ x: points.at(-1)?.x, y: points.at(-1)?.y })
  })

  it('puts road length before closure for a short open draft', () => {
    const points = completeTrack.points.slice(0, 1)
    const track = { ...completeTrack, points }
    const state = { currentTrack: track, editor: createEditorState(points, [], track.start, track.terrain, track) }
    const tips = draftGuidance(state, geometry.get(track))
    expect(tips[0]?.title).toBe('Add more road')
    expect(tips[0]?.detail).toContain('900 world units')
  })

  it('returns validation issues with their index and marked position', () => {
    const invalidTrack: Track = { ...completeTrack, trees: [{ x: 23, y: 41, rotation: Number.NaN }] }
    const editor = createEditorState(invalidTrack.points, invalidTrack.trees, invalidTrack.start, invalidTrack.terrain, invalidTrack)
    const state = { currentTrack: invalidTrack, editor }
    const tip = draftGuidance(state, geometry.get(invalidTrack))[0]
    expect(tip).toMatchObject({ title: 'Remove or replace the invalid tree', issueIndex: 0, position: { x: 23, y: 41 } })
  })

  it('offers the checkpoint tool for a complete road with no usable checkpoint', () => {
    const editor = { ...completeState.editor, recoveryCheckpoints: [] }
    const tips = draftGuidance({ ...completeState, editor }, geometry.get(completeTrack))
    expect(tips).toEqual([expect.objectContaining({ tool: 'checkpoint', title: 'Add a checkpoint' })])
  })

  it('returns no tips when the draft is complete', () => {
    expect(draftGuidance(completeState, geometry.get(completeTrack))).toEqual([])
  })
})
