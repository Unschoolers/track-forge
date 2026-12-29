// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { createEditorState } from '@/domain/editor/editorState'
import { DEFAULT_TEXTURE_BRUSH, ERASE_TEXTURE } from '@/domain/track/texturePaint'
import { DEFAULT_ZONE_BRUSH } from '@/domain/editor/zoneBrush'
import { createEditorToolPalette } from '@/ui/editor/editorToolPalette'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createEditorHistoryActions, createEditorTrackActions, createEditorStatus } from '@/ui/editor/editorFrameControls'

const editor = createEditorState([], [])
const editorUi: AppSnapshot['editorUi'] = {
  tool: 'draw',
  surface: 'street',
  structure: 'surface',
  terrainBrush: { mode: 'ground', radius: 96 },
  grid: false,
  cameraRequest: null,
  selectedCrossing: null,
  selectedPoint: null,
}

describe('editor mobile toolbox', () => {
  it('guides a fresh circuit through its first turn without reporting a drawing error', () => {
    const status = (draft: typeof editor, notice: string | null = null) => createEditorStatus(
      { currentTrack: null, editor: draft, editorUi, notice }, buildTrackGeometry(draft), vi.fn(),
    ).textContent
    expect(status(editor)).toBe('Draw your first turn')
    const stroke = createEditorState([{ x: 0, y: 0, surface: 'street' }, { x: 250, y: 120, surface: 'street' }])
    const open = { ...stroke, history: [editor] }
    expect(status(open)).toContain('checkered marker')
    expect(status(open, 'Zoom limit')).toBe('Zoom limit')
  })

  it('identifies the active tool and gives every action an on-screen text label', () => {
    const onTool = vi.fn()
    const palette = createEditorToolPalette({ editor, editorUi }, { tool: onTool })
    expect(palette.querySelector('details')?.open).toBe(false)
    expect(palette.querySelector('summary')?.textContent).toContain('Road')
    const controls = palette.querySelectorAll<HTMLButtonElement>('.tool-button')
    expect([...controls].map(control => control.dataset.tool)).toEqual([
      'draw', 'split', 'select', 'insert', 'start', 'checkpoint', 'paint', 'decorate',
      'structure', 'terrain', 'texture', 'zone', 'pan', 'tree', 'erase',
    ])
    palette.querySelector<HTMLButtonElement>('[data-tool="texture"]')?.click()
    expect(onTool).toHaveBeenCalledWith('texture')
    palette.querySelector<HTMLButtonElement>('[data-tool="split"]')?.click()
    expect(onTool).toHaveBeenCalledWith('split')
    palette.querySelector<HTMLButtonElement>('[data-tool="decorate"]')?.click()
    expect(onTool).toHaveBeenCalledWith('decorate')
    for (const control of controls) {
      expect(control.querySelector('.editor-control-label')?.textContent?.length).toBeGreaterThan(0)
      expect(control.getAttribute('aria-label')).toBeTruthy()
    }
    expect(palette.querySelector('[data-tool="draw"]')?.getAttribute('aria-pressed')).toBe('true')
    palette.querySelector<HTMLButtonElement>('[data-tool="insert"]')?.click()
    expect(onTool).toHaveBeenCalledWith('insert')
    palette.querySelector<HTMLButtonElement>('[data-tool="tree"]')?.click()
    expect(onTool).toHaveBeenCalledWith('tree')
  })

  it('replaces the ready hint with guidance for the active zone and preserves notices', () => {
    const stroke = createEditorState([{ x: 0, y: 0, surface: 'street' }, { x: 350, y: 120, surface: 'street' }])
    const zoneUi: AppSnapshot['editorUi'] = { ...editorUi, tool: 'zone', zoneBrush: { ...DEFAULT_ZONE_BRUSH, kind: 'wetlands' } }
    const state = { currentTrack: null, editor: stroke, editorUi: zoneUi, notice: null }
    const geometry = buildTrackGeometry(stroke)
    expect(createEditorStatus(state, geometry, vi.fn()).textContent).toBe('Wetlands · Add reeds along water')
    expect(createEditorStatus({ ...state, notice: 'Zone limit reached' }, geometry, vi.fn()).textContent).toBe('Zone limit reached')
  })

  it('names the layer that each eraser preserves', () => {
    const stroke = createEditorState([{ x: 0, y: 0, surface: 'street' }, { x: 350, y: 120, surface: 'street' }])
    const geometry = buildTrackGeometry(stroke)
    const hint = (ui: AppSnapshot['editorUi']) => createEditorStatus({
      currentTrack: null, editor: stroke, editorUi: ui, notice: null,
    }, geometry, vi.fn()).textContent
    expect(hint({ ...editorUi, tool: 'texture' })).toBe('Textures · Paint the ground')
    expect(hint({ ...editorUi, tool: 'texture', textureBrush: { ...DEFAULT_TEXTURE_BRUSH, material: ERASE_TEXTURE } }))
      .toBe('Erase ground paint · Keep scenery')
    expect(hint({ ...editorUi, tool: 'zone', zoneBrush: { ...DEFAULT_ZONE_BRUSH, kind: 'erase' } }))
      .toBe('Erase zones · Keep ground paint')
  })

  it('retains undo/redo and groups view commands in a discoverable menu', () => {
    const camera = vi.fn()
    const edit = vi.fn()
    const toggleGrid = vi.fn()
    const history = createEditorHistoryActions({ editorUi }, { camera, edit, toggleGrid })
    expect(history.querySelector('[data-action="undo"]')?.textContent).toContain('Undo')
    expect(history.querySelector('[data-action="redo"]')?.textContent).toContain('Redo')
    expect(history.querySelector('summary')?.textContent).toContain('VIEW')
    for (const control of history.querySelectorAll('.editor-view-items button')) {
      expect(control.querySelector('.editor-action-label')?.textContent).toBeTruthy()
    }
    history.querySelector<HTMLButtonElement>('[data-action="fit-track"]')?.click()
    expect(camera).toHaveBeenCalledWith('fit')
  })

  it('keeps the race library distinct from driving a draft and disables driving on an empty road', () => {
    const save = vi.fn()
    const load = vi.fn()
    const race = vi.fn()
    const edit = vi.fn()
    const testDrive = vi.fn()
    const actions = { save, load, race, edit, testDrive }
    const empty = createEditorTrackActions(actions, false, false)
    const drive = '[data-action="editor-test-drive"]'
    expect(empty.querySelector<HTMLButtonElement>(drive)?.disabled).toBe(true)
    expect(createEditorTrackActions(actions, true, true).querySelector(drive)).toBeNull()
    const controls = createEditorTrackActions(actions, false, true)
    const labels = [...controls.querySelectorAll('.editor-action-label')].map((el) => el.textContent)
    expect(labels).toEqual(['Save', 'Clear', 'Open', 'Race', 'Drive'])
    controls.querySelector<HTMLButtonElement>('[data-action="save-track"]')?.click()
    controls.querySelector<HTMLButtonElement>('[data-action="clear-track"]')?.click()
    controls.querySelector<HTMLButtonElement>('[data-action="load-track"]')?.click()
    controls.querySelector<HTMLButtonElement>('[data-action="editor-race"]')?.click()
    expect(save).toHaveBeenCalledOnce()
    expect(edit).toHaveBeenCalledWith({ type: 'clear' })
    expect(load).toHaveBeenCalledOnce()
    expect(race).toHaveBeenCalledOnce()
    expect(testDrive).not.toHaveBeenCalled()
    controls.querySelector<HTMLButtonElement>(drive)?.click()
    expect(testDrive).toHaveBeenCalledOnce()
    expect(race).toHaveBeenCalledOnce()
  })
})

it('switches directly between drawing and scenery without opening the toolbox', () => {
  const tool = vi.fn()
  for (const [active, next] of [['draw', 'tree'], ['tree', 'draw']] as const) {
    const palette = createEditorToolPalette({ editor, editorUi: { ...editorUi, tool: active } }, { tool })
    palette.querySelector<HTMLButtonElement>('[data-action="swap-road-props"]')?.click()
    expect(tool).toHaveBeenLastCalledWith(next)
    expect(palette.querySelector('details')?.open).toBe(false)
  }
  const split = createEditorToolPalette({ editor, editorUi: { ...editorUi, tool: 'split' } }, { tool })
  expect(split.querySelector('[data-action="swap-road-props"]')).toBeNull()
})
