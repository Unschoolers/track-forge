// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { captureEditorDockFocus, restoreEditorDockFocus } from '@/ui/editor/editorDockFocus'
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
  it('is available in every environment and leaves the existing terrain tool accessible', () => {
    const editor = createEditorState()
    for (const environmentId of ['grass', 'cityscape', 'kids-room', 'desert'] as const) {
      const palette = createEditorToolPalette({ editorUi, editor: { ...editor, environmentId } }, { tool: vi.fn() })
      expect(palette.querySelector('[data-tool="texture"]')?.getAttribute('aria-label')).toBe('Paint ground textures')
      expect(palette.querySelector('[data-tool="zone"]')?.getAttribute('aria-label')).toBe('Place scenery zones')
      expect(palette.querySelector('[data-tool="terrain"]')).toBeTruthy()
    }
  })

  it.each([
    { environmentId: 'cityscape', full: ['Concrete', 'Old stone', 'Weathered asphalt', 'Erase'], short: ['Concrete', 'Old stone', 'Asphalt', 'Erase'] },
    { environmentId: 'desert', full: ['Red sandstone', 'Oasis grass', 'Casino terrazzo', 'Erase'], short: ['Red rock', 'Grass', 'Terrazzo', 'Erase'] },
  ] as const)('$environmentId uses compact texture labels and retains the full accessible names', ({ environmentId, full, short }) => {
    const texture = vi.fn()
    const dock = createEditorContextDock({ editorUi, editor: { ...createEditorState(), environmentId } }, {
      texture, zone: vi.fn(), surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
      terrainRadius: vi.fn(), scenery: vi.fn(),
    })
    const controls = [...dock.querySelectorAll<HTMLButtonElement>('.texture-materials button')]
    expect(controls.map(control => control.textContent)).toEqual(short)
    expect(controls.map(control => control.getAttribute('aria-label'))).toEqual(full)
    expect(controls.map(control => control.title)).toEqual(full)
    requireFixture(dock.querySelector<HTMLButtonElement>('[data-action="texture-material-2"]')).click()
    expect(texture).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_TEXTURE_BRUSH, material: 2 })
  })

  it('keeps the keyboard on the same control across consecutive dock updates', () => {
    const root = document.body.appendChild(document.createElement('div'))
    const mount = () => root.replaceChildren(createEditorContextDock({ editorUi, editor: createEditorState() }, {
      texture: vi.fn(), zone: vi.fn(), surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
      terrainRadius: vi.fn(), scenery: vi.fn(),
    }))
    try {
      mount()
      for (const action of ['texture-opacity', 'texture-radius-176', 'texture-material-3']) {
        const field = () => requireFixture(root.querySelector<HTMLElement>(`[data-action="${action}"]`))
        field().focus()
        const captured = captureEditorDockFocus(root)
        mount()
        restoreEditorDockFocus(root, captured)
        expect(document.activeElement).toBe(field())
      }
    } finally {
      root.remove()
    }
  })

  it('changes only the selected property and commits opacity once on release', () => {
    const texture = vi.fn()
    const dock = createEditorContextDock({ editorUi, editor: createEditorState() }, {
      texture, zone: vi.fn(), surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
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
