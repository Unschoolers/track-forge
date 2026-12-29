// @vitest-environment jsdom

import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { loadSceneryBitmapArt } from '@/presentation/environments/sceneryBitmapArt'
import { showEditorReview } from '@/ui/editor/showEditorReview'
import { activate } from '../../qa/visual/menus/fixtures'
import { reviewFixture } from '../../qa/visual/menus/editorReview'

vi.mock('@/presentation/environments/sceneryBitmapArt', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/environments/sceneryBitmapArt')>(),
  loadSceneryBitmapArt: vi.fn(async () => undefined),
}))
vi.mock('@/presentation/environments/editorReviewMap', () => ({
  paintReviewMap: function* () { yield },
}))

beforeEach(() => { vi.useFakeTimers() })
afterEach(() => {
  vi.useRealTimers()
  vi.clearAllMocks()
})

function open(state: AppSnapshot) {
  const dispatch = vi.fn<(command: AppCommand) => void>()
  const { element, dispose } = showEditorReview(state, { dispatch }, new TrackGeometryService())
  return { element, dispose, dispatch }
}

it('uses the unsaved road and opens its endpoint without changing the draft', async () => {
  const { state } = reviewFixture(true)
  const original = JSON.stringify(state.editor)
  const { element, dispatch, dispose } = open(state)
  expect(element.textContent).toContain('Close the circuit')
  activate(element, 'review-show-tip')
  const last = state.editor.points.at(-1)
  expect(dispatch.mock.calls).toEqual([
    [{ type: 'close-overlay' }],
    [{ type: 'request-editor-camera', action: { issueIndex: 0, position: { x: last?.x, y: last?.y } } }],
  ])
  dispose()
  await vi.runAllTimersAsync()
  expect(loadSceneryBitmapArt).not.toHaveBeenCalled()
  expect(JSON.stringify(state.editor)).toBe(original)
})

it('explains the density threshold, navigates types and focuses a real site while preserving the issue selection', async () => {
  const { state } = reviewFixture(true)
  const cameraRequest = { sequence: 7, action: { issueIndex: 2 } }
  const { element, dispatch, dispose } = open({ ...state, editorUi: { ...state.editorUi, cameraRequest } })
  await vi.runAllTimersAsync()
  expect(element.textContent).toContain('Farms · 0')
  expect(element.textContent).toContain('at least 40%')
  activate(element, 'review-zoom')
  activate(element, 'review-next')
  await vi.runAllTimersAsync()
  expect(element.textContent).toContain('Dark Forest')
  expect(element.querySelector('canvas')?.getAttribute('aria-label')).toContain('Detail')
  activate(element, 'review-previous')
  activate(element, 'review-zoom')
  await vi.runAllTimersAsync()
  expect(element.querySelector('canvas')?.getAttribute('aria-label')).toContain('draft')
  expect(loadSceneryBitmapArt).toHaveBeenCalledTimes(1)
  activate(element, 'review-show')
  expect(dispatch.mock.calls).toEqual([
    [{ type: 'close-overlay' }],
    [{ type: 'request-editor-camera', action: { issueIndex: 2, position: { x: expect.any(Number), y: expect.any(Number) } } }],
  ])
  dispose()
})

it('offers the right tools on an empty track without requiring any scenery or road', async () => {
  const { state } = reviewFixture(true)
  const blank = { ...state, editor: createEditorState() }
  for (const [action, tool] of [['review-paint', 'zone'], ['review-use-tool', 'draw']] as const) {
    const { element, dispatch, dispose } = open(blank)
    await vi.runAllTimersAsync()
    expect(element.textContent).toContain('No zones painted')
    activate(element, action)
    expect(dispatch.mock.calls).toEqual([[{ type: 'close-overlay' }], [{ type: 'set-editor-tool', tool }]])
    dispose()
  }
})

it('keeps counts and guidance usable if artwork is unavailable', async () => {
  vi.mocked(loadSceneryBitmapArt).mockRejectedValueOnce(new Error('Artwork offline'))
  const { element, dispose } = open(reviewFixture(false).state)
  await vi.runAllTimersAsync()
  expect(element.textContent).toContain('Farms · 2')
  expect(element.textContent).toContain('Road checks passed')
  expect(element.textContent).toContain('Preview artwork unavailable')
  dispose()
})
