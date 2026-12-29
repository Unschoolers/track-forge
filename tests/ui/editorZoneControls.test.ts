// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createEditorState } from '@/domain/editor/editorState'
import type { AppSnapshot } from '@/application/appState'
import { DEFAULT_ZONE_BRUSH, type ZoneBrush } from '@/domain/editor/zoneBrush'
import { MAX_ZONE_SEED, ZONE_KINDS, type ZoneCell } from '@/domain/track/sceneryZones'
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

function zoneDock(brush: ZoneBrush = DEFAULT_ZONE_BRUSH, options: {
  editor?: Partial<AppSnapshot['editor']>
  ui?: Partial<AppSnapshot['editorUi']>
} = {}) {
  const zone = vi.fn()
  const zoneEditMode = vi.fn()
  const zoneDensity = vi.fn()
  const dock = createEditorContextDock({
    editorUi: { ...editorUi, zoneBrush: brush, ...options.ui },
    editor: { ...createEditorState(), ...options.editor },
  }, {
    texture: vi.fn(), zone, zoneEditMode, zoneDensity, surface: vi.fn(), decoration: vi.fn(), structure: vi.fn(), terrainMode: vi.fn(),
    terrainRadius: vi.fn(), scenery: vi.fn(),
  })
  const click = (action: string) => requireFixture(dock.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
  return { dock, click, zone, zoneEditMode, zoneDensity }
}

describe('environment zone controls', () => {
  it('offers a dedicated tool after Textures in every environment', () => {
    const editor = createEditorState()
    for (const environmentId of ['grass', 'cityscape', 'kids-room', 'desert'] as const) {
      const palette = createEditorToolPalette({ editorUi, editor: { ...editor, environmentId } }, { tool: vi.fn() })
      const tool = palette.querySelector('[data-tool="zone"]')
      expect(tool).not.toBeNull()
      if (!tool) continue
      expect(tool.previousElementSibling?.getAttribute('data-tool')).toBe('texture')
      expect(tool.textContent).toBe('Zones')
      expect(tool.getAttribute('aria-pressed')).toBe('true')
    }
  })

  it('shows distinct illustrated choices, full names, and updates only the selected brush setting', () => {
    const { dock, click, zone } = zoneDock()
    expect(dock.dataset.layout).toBe('three-row')
    expect(dock.querySelectorAll('canvas')).toHaveLength(ZONE_KINDS.length)
    const kinds = [...dock.querySelectorAll('.zone-kinds button')]
    const names = ['Forest', 'Dark Forest', 'Rocky Wilderness', 'Wetlands', 'Pasture', 'Orchard', 'Small Town', 'Spectators', 'Erase zones']
    expect(kinds.map(kind => kind.getAttribute('aria-label'))).toEqual(names)
    expect(kinds.map(kind => kind.getAttribute('title'))).toEqual(names)
    for (const kind of ['pasture', 'orchard', 'small-town']) {
      click(`zone-kind-${kind}`)
      expect(zone).toHaveBeenLastCalledWith({ ...DEFAULT_ZONE_BRUSH, kind })
    }
    click('zone-kind-wetlands')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, kind: 'wetlands' })
    click('zone-radius-256')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, radius: 256 })
  })

  it('selects each Kids’ Room zone without changing the brush settings', () => {
    const { dock, click, zone } = zoneDock(DEFAULT_ZONE_BRUSH, { editor: { environmentId: 'kids-room' } })
    expect([...dock.querySelectorAll('.zone-kinds button')].map(kind => kind.getAttribute('aria-label'))).toEqual([
      'Laundry Pile', 'Cozy Corner', 'Building Blocks', 'Arts & Crafts', 'Toy Box', 'Bedtime', 'Toy Spectators', 'Erase zones',
    ])
    for (const kind of ['kids-laundry', 'kids-cozy', 'kids-bricks', 'kids-crafts', 'kids-toys', 'kids-bedtime', 'spectators', 'erase']) {
      click(`zone-kind-${kind}`)
      expect(zone).toHaveBeenLastCalledWith({ ...DEFAULT_ZONE_BRUSH, kind })
    }
  })

  it('offers Cityscape kinds with a dedicated density row and no cell meter', () => {
    const city: ZoneCell = { x: 1, y: 0, kind: 'city-old-town', density: 80, seed: 0 }
    const { dock, click, zone, zoneEditMode } = zoneDock(DEFAULT_ZONE_BRUSH, {
      editor: { environmentId: 'cityscape', sceneryZones: [{ ...city, kind: 'forest' }, { ...city, x: 2, kind: 'forest' }], cityscapeAppearance: { sceneryZones: [city] } },
    })
    expect([...dock.querySelectorAll('.zone-kinds button')].map(kind => kind.getAttribute('aria-label'))).toEqual([
      'Old Town', 'Downtown', 'Industrial & Harbor', 'Urban Park', 'Race Festival', 'Erase zones',
    ])
    expect(dock.querySelector('[data-action="zone-kind-city-old-town"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(dock.textContent).not.toContain('cells')
    expect(dock.querySelector('progress')).toBeNull()
    expect(dock.querySelector('.zone-density-controls input')).not.toBeNull()
    click('zone-kind-city-industrial')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, kind: 'city-industrial' })
    click('zone-edit-mode')
    expect(zoneEditMode).toHaveBeenCalledExactlyOnceWith(true)
  })

  it('selects each Desert zone in the existing illustrated controls', () => {
    const { dock, click, zone } = zoneDock(DEFAULT_ZONE_BRUSH, { editor: { environmentId: 'desert' } })
    expect([...dock.querySelectorAll('.zone-kinds button')].map(kind => kind.getAttribute('aria-label'))).toEqual([
      'Red Canyon', 'Oasis', 'Route 66', 'Ghost Town', 'Casino Strip', 'Area 51', 'Rally Camp', 'Erase zones',
    ])
    expect(dock.querySelectorAll('.zone-kinds canvas')).toHaveLength(7)
    click('zone-kind-desert-strip')
    expect(zone).toHaveBeenCalledWith({ ...DEFAULT_ZONE_BRUSH, kind: 'desert-strip' })
  })

  it('offers selection guidance then edits the connected region’s density once on release', () => {
    const city: ZoneCell = { x: 1, y: 0, kind: 'city-old-town', density: 30, seed: 0 }
    const editor = { environmentId: 'cityscape' as const, cityscapeAppearance: { sceneryZones: [
      city, { ...city, x: 2, density: 70 }, { ...city, x: 4, density: 90 },
    ] } }
    const waiting = zoneDock(DEFAULT_ZONE_BRUSH, { editor, ui: { zoneEditMode: true } })
    expect(waiting.dock.dataset.layout).toBe('two-row')
    expect(waiting.dock.textContent).toContain('Tap a painted zone')
    expect(waiting.dock.querySelector('input')).toBeNull()
    const { dock, click, zone, zoneDensity, zoneEditMode } = zoneDock(DEFAULT_ZONE_BRUSH, {
      editor, ui: { zoneEditMode: true, selectedZone: { x: 1, y: 0 } },
    })
    expect(dock.querySelector('.zone-selection-label')?.textContent).toBe('Old Town')
    expect(dock.querySelector('[data-action="zone-shuffle"]')).toBeNull()
    const input = requireFixture(dock.querySelector('input'))
    expect(input.value).toBe('50')
    expect(input.getAttribute('aria-valuetext')).toBe('Mixed densities')
    expect(dock.textContent).toContain('Mixed')
    input.value = '63'
    input.dispatchEvent(new Event('input'))
    expect(dock.textContent).toContain('63%')
    expect(zoneDensity).not.toHaveBeenCalled()
    input.dispatchEvent(new Event('change'))
    expect(zoneDensity).toHaveBeenCalledExactlyOnceWith(63)
    expect(zone).not.toHaveBeenCalled()
    expect(dock.querySelector('[data-action="zone-edit-mode"]')?.textContent).toBe('Done')
    click('zone-edit-mode')
    expect(zoneEditMode).toHaveBeenCalledExactlyOnceWith(false)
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
