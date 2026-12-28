// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import { DEFAULT_ZONE_BRUSH, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { MAX_ZONE_SEED, ZONE_KINDS } from '@/domain/track/sceneryZones'
import { createEditorContextDock } from '@/ui/editor/editorContextDock'
import { captureEditorDockFocus, restoreEditorDockFocus } from '@/ui/editor/editorDockFocus'
import { createEditorToolPalette } from '@/ui/editor/editorToolPalette'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/zoneStamps', () => ({
  zoneThumbnail: () => document.createElement('canvas'),
}))

const editorUi = {
  tool: 'zone', surface: 'street', structure: 'surface', terrainBrush: { mode: 'water', radius: 48 },
  grid: false, cameraRequest: null, selectedCrossing: null, selectedPoint: null,
} as const

function zoneDock(brush: ZoneBrush = DEFAULT_ZONE_BRUSH) {
  const zone = vi.fn()
  const dock = createEditorContextDock({ editorUi: { ...editorUi, zoneBrush: brush }, editor: createEditorState() }, {
    texture: vi.fn(), zone, surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
    terrainRadius: vi.fn(), scenery: vi.fn(),
  })
  const click = (action: string) => requireFixture(dock.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { dock, click, zone }
}

describe('Meadow zone controls', () => {
  it('offers a dedicated tool after Textures in Meadow only', () => {
    const editor = createEditorState()
    for (const environmentId of ['grass', 'cityscape', 'kids-room', 'desert'] as const) {
      const palette = createEditorToolPalette({ editorUi, editor: { ...editor, environmentId } }, { tool: vi.fn() })
      const tool = palette.querySelector('[data-tool="zone"]')
      expect(Boolean(tool)).toBe(environmentId === 'grass')
      if (!tool) continue
      expect(tool.previousElementSibling?.getAttribute('data-tool')).toBe('texture')
      expect(tool.textContent).toBe('Zones')
      expect(tool.getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('shows distinct illustrated choices, full names, and updates only the selected brush setting', () => {
    const { dock, click, zone } = zoneDock()
    expect(dock.dataset.layout).toBe('two-row')
    expect(dock.querySelectorAll('canvas')).toHaveLength(ZONE_KINDS.length)
    const kinds = [...dock.querySelectorAll('.zone-kinds button')]
    const names = ['Forest', 'Dark Forest', 'Rocky Wilderness', 'Wetlands', 'Spectators', 'Erase zones']
    expect(kinds.map(kind => kind.getAttribute('aria-label'))).toEqual(names)
    expect(kinds.map(kind => kind.getAttribute('title'))).toEqual(names)
    click('zone-kind-wetlands')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, kind: 'wetlands' })
    click('zone-radius-256')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, radius: 256 })
  })

  it('updates the density percentage while dragging and commits once on release', () => {
    const { dock, zone } = zoneDock()
    const input = requireFixture(dock.querySelector('input'))
    input.value = '43'
    input.dispatchEvent(new Event('input'))
    expect(dock.textContent).toContain('43%')
    expect(input.getAttribute('aria-valuetext')).toBe('43%')
    expect(zone).not.toHaveBeenCalled()
    input.dispatchEvent(new Event('change'))
    expect(zone).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_ZONE_BRUSH, density: 43 })
  })

  it('shuffles to another valid seed and disables paint-only controls for the eraser', () => {
    const brush = { ...DEFAULT_ZONE_BRUSH, seed: MAX_ZONE_SEED }
    const { click, zone } = zoneDock(brush)
    const random = vi.spyOn(Math, 'random').mockReturnValue(0)
    try {
      click('zone-shuffle')
      expect(zone).toHaveBeenCalledExactlyOnceWith({ ...brush, seed: 0 })
      const erase = zoneDock({ ...brush, kind: 'erase' })
      expect(erase.dock.querySelector('input')?.disabled).toBe(true)
      erase.click('zone-shuffle')
      expect(erase.zone).not.toHaveBeenCalled()
    } finally {
      random.mockRestore()
    }
  })

  it('keeps keyboard focus on the updated brush selection', () => {
    const parent = document.body.appendChild(document.createElement('div'))
    const control = () => requireFixture(parent.querySelector<HTMLButtonElement>('[data-action="zone-kind-rocky"]'))
    try {
      parent.append(zoneDock().dock)
      control().focus()
      const focus = captureEditorDockFocus(parent)
      parent.replaceChildren(zoneDock({ ...DEFAULT_ZONE_BRUSH, kind: 'rocky' }).dock)
      restoreEditorDockFocus(parent, focus)
      expect(document.activeElement).toBe(control())
      expect(control().getAttribute('aria-pressed')).toBe('true')
    } finally {
      parent.remove()
    }
  })
})
