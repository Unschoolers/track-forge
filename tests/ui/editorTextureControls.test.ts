// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { createEditorToolPalette } from '@/ui/editor/editorToolPalette'
import { createEditorContextDock } from '@/ui/editor/editorContextDock'
import { DEFAULT_TEXTURE_BRUSH, GRASS_MATERIALS } from '@/domain/track/texturePaint'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/texturePaint', () => ({
  textureSwatch: () => document.createElement('canvas'),
}))

const editorUi = {
  tool: 'texture', surface: 'street', structure: 'surface', terrainBrush: { mode: 'water', radius: 48 },
  grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
} as const

describe('texture tool', () => {
  it('is available only on Grass and leaves the existing terrain tool accessible', () => {
    const editor = createEditorState()
    for (const environmentId of ['grass', 'cityscape', 'kids-room', 'desert'] as const) {
      const palette = createEditorToolPalette({ editorUi, editor: { ...editor, environmentId } }, { tool: vi.fn() })
      expect(Boolean(palette.querySelector('[data-tool="texture"]'))).toBe(environmentId === 'grass')
      expect(palette.querySelector('[data-tool="terrain"]')).toBeTruthy()
    }
  })

  it('changes only the selected property and commits opacity once on release', () => {
    const texture = vi.fn()
    const dock = createEditorContextDock({ editorUi, editor: createEditorState() }, {
      texture, surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
      terrainRadius: vi.fn(), scenery: vi.fn(),
    })
    expect(dock.querySelectorAll('canvas')).toHaveLength(GRASS_MATERIALS.length)
    const click = (action: string) => requireFixture(dock.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
    click('texture-material-3')
    expect(texture).toHaveBeenCalledWith({ ...DEFAULT_TEXTURE_BRUSH, material: 3 })
    click('texture-radius-176')
    expect(texture).toHaveBeenCalledWith({ ...DEFAULT_TEXTURE_BRUSH, radius: 176 })
    texture.mockClear()
    const input = requireFixture(dock.querySelector('input'))
    input.value = '65'
    input.dispatchEvent(new Event('input'))
    expect(dock.textContent).toContain('65%')
    expect(texture).not.toHaveBeenCalled()
    input.dispatchEvent(new Event('change'))
    expect(texture).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_TEXTURE_BRUSH, opacity: .65 })
  })
})
