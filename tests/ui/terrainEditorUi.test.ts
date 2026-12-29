// @vitest-environment jsdom

import { readFileSync } from 'node:fs'
import { describe, expect, it, vi } from 'vitest'
import type { AppCommand, AppSnapshot } from '@/application/appState'
import type { Preferences } from '@/application/ports/storage'
import { createEditorState } from '@/domain/editor/editorState'
import { resolvedSceneryVariant } from '@/presentation/environments/sceneryBitmapArt'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { DomUiHost, type UiControllerPort } from '@/ui/uiHost'
import { createUiRuntime } from './uiRuntime'

const track = createStarterTrack(asTrackId('terrain-ui'), 1)
const preferences: Preferences = {
  car: 'blue',
  difficulty: 'normal',
  audioEnabled: true,
  hapticsEnabled: true,
  dynamicZoomEnabled: true,
}

function terrainSnapshot(): AppSnapshot {
  return {
    mode: 'editor',
    paused: false,
    overlay: { type: 'none' },
    tracks: [track],
    currentTrack: track,
    editor: createEditorState(track.points, track.trees, undefined, track.terrain),
    preferences,
    editorUi: {
      tool: 'terrain',
      surface: 'street',
      structure: 'surface',
      terrainBrush: { mode: 'ground', radius: 96 },
      grid: false,
      cameraRequest: null,
      selectedCrossing: null,
      selectedPoint: null,
    },
    scoresByTrack: {},
    notice: null,
  }
}

function setup(snapshot = terrainSnapshot()) {
  const root = document.createElement('div')
  const port: UiControllerPort = {
    snapshot: () => snapshot,
    dispatch: vi.fn<(command: AppCommand) => void>(),
    subscribe: vi.fn(() => () => undefined),
  }
  const host = new DomUiHost(root, port, createUiRuntime())
  host.mount()
  return { root, port, host }
}

describe('scenery transformation controls', () => {
  it('previews the chosen brush and switches back to Random without changing family', () => {
    const base = terrainSnapshot()
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [], undefined, undefined, { environmentId: 'kids-room' }),
      editorUi: { ...base.editorUi, tool: 'tree', sceneryChoice: 'kids-book', sceneryVariant: 2 },
    })
    const appearance = root.querySelector('[aria-label="Appearance"]')
    expect([...root.querySelectorAll<HTMLElement>('[data-frame]')].map(node => node.dataset.frame))
      .toEqual(['kids-book', 'kids-book-2', 'kids-book-3', 'kids-book-4'])
    expect(appearance?.querySelector('[aria-pressed="true"]')?.getAttribute('aria-label')).toBe('Variation 2')
    root.querySelector<HTMLButtonElement>('[data-action="scenery-variant-4"]')?.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-editor-scenery', choice: 'kids-book', variant: 4 })
    root.querySelector<HTMLButtonElement>('[data-action="scenery-variant-random"]')?.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-editor-scenery', choice: 'kids-book' })
    host.destroy()
  })

  it('marks the Random result and pins or copies its exact view at one tap', () => {
    const base = terrainSnapshot()
    const target = { type: 'prop' as const, index: 0 }
    const house = { kind: 'city-house', x: 22, y: -9, facing: 'east', scale: 1.2 } as const
    const variant = resolvedSceneryVariant(house)
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [house] }),
      editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
    })
    const pin = root.querySelector<HTMLButtonElement>('.scenery-variant[aria-current="true"]')
    expect(pin?.getAttribute('aria-pressed')).toBe('false')
    const roof = pin?.querySelector<HTMLElement>(`[data-frame="${variant === 1 ? 'city-house' : `city-house-${variant}`}"]`)
    expect(roof?.style.rotate).toBe('270deg')
    expect(roof?.classList.contains('scenery-mirrored')).toBe(false)
    pin?.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'editor', command: {
      type: 'transform-scenery', target, transform: { rotation: 0, scale: 1.2, facing: 'east', variant },
    } })
    root.querySelector<HTMLButtonElement>('[data-action="scenery-copy"]')?.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-editor-scenery-copy', copy: { ...house, variant } })
    host.destroy()
  })

  it('chooses a shelter opening independently of appearance and restores its default direction', () => {
    const base = terrainSnapshot()
    const target = { type: 'prop' as const, index: 0 }
    const shelter = { kind: 'city-bus-stop', x: 0, y: 0, facing: 'north', rotation: 180, variant: 3 } as const
    const { root, port, host } = setup({
      ...base, editor: createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [shelter] }),
      editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
    })
    expect(root.querySelector('.scenery-variants [aria-current]')).toBeNull()
    expect(root.querySelector('[aria-pressed="true"] [data-frame="city-bus-stop-3"]')).not.toBeNull()
    expect(root.querySelector('[data-action="scenery-face-camera"]')).toBeNull()
    expect(root.querySelector('[data-action="scenery-flip"]')).toBeNull()
    for (const direction of ['south', 'west', 'east', 'default']) {
      root.querySelector<HTMLButtonElement>(`[data-action="scenery-face-${direction}"]`)?.click()
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'editor', command: {
        type: 'transform-scenery', target, transform: { rotation: 180, scale: 1, variant: 3, ...(direction === 'default' ? {} : { facing: direction }) },
      } })
    }
    host.destroy()
  })

  it('labels the bin direction as Front and uses top-down roof controls', () => {
    const base = terrainSnapshot()
    const target = { type: 'prop' as const, index: 0 }
    const bin = { kind: 'city-trash-bin', x: 0, y: 0, facing: 'east', rotation: 45, variant: 2 } as const
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [], undefined, undefined, { environmentId: 'cityscape', scenery: [bin] }),
      editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
    })
    expect(root.querySelector('[aria-label="Front direction"]')).not.toBeNull()
    expect(root.querySelector('[data-action="scenery-face-camera"]')).toBeNull()
    expect(root.querySelector('[data-action="scenery-flip"]')).toBeNull()
    const rotation = root.querySelector<HTMLInputElement>('[data-action="scenery-rotation"]')
    if (!rotation) throw new Error('Missing bin rotation slider')
    rotation.value = '90'
    rotation.dispatchEvent(new Event('change'))
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: {
      type: 'transform-scenery', target, transform: { rotation: 90, scale: 1, variant: 2, facing: 'east' },
    } })
    host.destroy()
  })

  it.each([['cityscape', 'city-house'], ['kids-room', 'kids-teddy']] as const)(
    'rotates a %s prop in the world and keeps the facing and variant independently editable', (environmentId, kind) => {
      const base = terrainSnapshot()
      const target = { type: 'prop' as const, index: 0 }
      const prop = { kind, x: 0, y: 0, facing: 'north', rotation: 35, variant: 3 } as const
      const { root, port, host } = setup({
        ...base, editor: createEditorState([], [], undefined, undefined, { environmentId, scenery: [prop] }),
        editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
      })
      expect(root.querySelector<HTMLElement>(`[aria-pressed="true"] [data-frame="${kind}-3"]`)?.style.rotate).toBe('215deg')
      expect(root.querySelector('[data-action="scenery-face-camera"]')).toBeNull()
      expect(root.querySelector('[data-action="scenery-flip"]')).toBeNull()
      const rotation = root.querySelector<HTMLInputElement>('[data-action="scenery-rotation"]')
      if (!rotation) throw new Error('Missing prop rotation slider')
      rotation.value = '75'
      rotation.dispatchEvent(new Event('change'))
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: {
        type: 'transform-scenery', target, transform: { rotation: 75, scale: 1, variant: 3, facing: 'north' },
      } })
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'preview-scenery-rotation', target, rotation: null })
      for (const direction of ['south', 'west', 'east', 'default']) {
        root.querySelector<HTMLButtonElement>(`[data-action="scenery-face-${direction}"]`)?.click()
        expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'editor', command: {
          type: 'transform-scenery', target, transform: { rotation: 35, scale: 1, variant: 3, ...(direction === 'default' ? {} : { facing: direction }) },
        } })
      }
      host.destroy()
    },
  )

  it('edits the selected house independently of the brush and keeps unrelated settings', () => {
    const base = terrainSnapshot()
    const target = { type: 'prop' as const, index: 0 }
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [], undefined, undefined, {
        environmentId: 'cityscape', scenery: [{ kind: 'city-house', x: 0, y: 0, rotation: 170, scale: 1.2, variant: 2 }],
      }),
      editorUi: { ...base.editorUi, tool: 'tree', sceneryChoice: 'city-bus-stop', sceneryVariant: 4, selectedScenery: target },
    })
    expect(root.querySelector<HTMLElement>('[aria-pressed="true"] [data-frame="city-house-2"]')?.style.rotate).toBe('170deg')
    expect(root.querySelector('[aria-label="Default orientation"]')?.getAttribute('aria-pressed')).toBe('true')
    for (const [action, transform] of [
      ['variant-1', { rotation: 170, scale: 1.2, variant: 1 }],
      ['variant-random', { rotation: 170, scale: 1.2 }],
      ['transform-reset', { rotation: 0, scale: 1, variant: 2 }],
    ] as const) {
      root.querySelector<HTMLButtonElement>(`[data-action="scenery-${action}"]`)?.click()
      expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'editor', command: { type: 'transform-scenery', target, transform } })
    }
    host.destroy()
  })

  it('shows the selected season and preserves the canopy when rotating', () => {
    const base = terrainSnapshot()
    const target = { type: 'tree' as const, index: 0 }
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [{ x: 1, y: 2, season: 'winter', variant: 3 }]),
      editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
    })
    expect(root.querySelector('[aria-pressed="true"] [data-frame="tree-winter-3"]')).not.toBeNull()
    const slider = root.querySelector<HTMLInputElement>('[data-action="scenery-rotation"]')
    if (!slider) throw new Error('Missing rotation')
    slider.value = '70'
    slider.dispatchEvent(new Event('change'))
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: {
      type: 'transform-scenery', target, transform: { rotation: 70, scale: 1, variant: 3 },
    } })
    host.destroy()
  })

  it('dispatches season, bounded size, rotation and reset for the selected tree', () => {
    const base = terrainSnapshot()
    const target = { type: 'tree' as const, index: 0 }
    const { root, port, host } = setup({
      ...base,
      editor: createEditorState([], [{ x: 0, y: 0, rotation: 20, scale: 1.2 }]),
      editorUi: { ...base.editorUi, tool: 'tree', selectedScenery: target },
    })
    const season = root.querySelector<HTMLInputElement>('[data-action="tree-season"]')
    const size = root.querySelector<HTMLInputElement>('[data-action="scenery-scale"]')
    if (!season || !size) throw new Error('Missing scenery sliders')
    expect([season.type, season.min, season.max, season.step, season.value]).toEqual(['range', '0', '3', '1', '1'])
    expect([size.type, size.min, size.max, size.step, size.value]).toEqual(['range', '50', '150', '5', '120'])
    vi.mocked(port.dispatch).mockClear()
    season.value = '3'
    season.dispatchEvent(new Event('input', { bubbles: true }))
    expect(season.getAttribute('aria-valuetext')).toBe('Winter')
    expect(port.dispatch).not.toHaveBeenCalled()
    season.dispatchEvent(new Event('change', { bubbles: true }))
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: { type: 'set-tree-season', index: 0, season: 'winter' } })
    vi.mocked(port.dispatch).mockClear()
    size.value = '125'
    size.dispatchEvent(new Event('input', { bubbles: true }))
    expect(root.textContent).toContain('Size: 125%')
    expect(port.dispatch).not.toHaveBeenCalled()
    size.dispatchEvent(new Event('change', { bubbles: true }))
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: { type: 'transform-scenery', target, transform: { rotation: 20, scale: 1.25 } } })
    const slider = root.querySelector<HTMLInputElement>('[data-action="scenery-rotation"]')
    expect(slider).not.toBeNull()
    if (!slider) throw new Error('Missing scenery rotation control')
    vi.mocked(port.dispatch).mockClear()
    slider.value = '45'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    slider.value = '135'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(port.dispatch).toHaveBeenNthCalledWith(1, { type: 'preview-scenery-rotation', target, rotation: 45 })
    expect(port.dispatch).toHaveBeenNthCalledWith(2, { type: 'preview-scenery-rotation', target, rotation: 135 })
    expect(root.textContent).toContain('Rotation: 135°')
    expect(port.dispatch).toHaveBeenCalledTimes(2)
    slider.dispatchEvent(new Event('change', { bubbles: true }))
    expect(port.dispatch).toHaveBeenCalledTimes(4)
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'preview-scenery-rotation', target, rotation: null })
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: { type: 'transform-scenery', target, transform: { rotation: 135, scale: 1.2 } } })
    root.querySelector<HTMLButtonElement>('[data-action="scenery-transform-reset"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'editor', command: { type: 'transform-scenery', target, transform: { rotation: 0, scale: 1 } } })
    const close = root.querySelector<HTMLButtonElement>('[data-action="close-scenery-control"]')
    if (!close) throw new Error('Missing scenery close button')
    expect(close.getAttribute('aria-label')).toBe('Close scenery transformation')
    vi.mocked(port.dispatch).mockClear()
    close.click()
    expect(port.dispatch).toHaveBeenCalledTimes(1)
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'select-editor-scenery', target: null })
    host.destroy()
  })
})

describe('terrain editor chrome', () => {
  it('dispatches terrain kind and every radius action from the shared context dock', () => {
    const { root, port, host } = setup()

    expect(root.querySelector('[data-terrain-brush="ground"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(root.querySelector('[data-terrain-brush="level-1"]')?.getAttribute('aria-label')).toBe('Paint terrain at absolute level 1')
    expect(root.querySelector('[data-terrain-brush="level-2"]')?.getAttribute('aria-label')).toBe('Paint terrain at absolute level 2')
    root.querySelector<HTMLButtonElement>('[data-terrain-brush="level-1"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-terrain-brush="level-2"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-terrain-brush="water"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-terrain-radius="48"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-terrain-radius="96"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-terrain-radius="160"]')?.click()

    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-terrain-mode',
      mode: 'level-1',
    })
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-terrain-mode',
      mode: 'level-2',
    })
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-terrain-mode',
      mode: 'water',
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(4, {
      type: 'set-editor-terrain-radius',
      radius: 48,
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(5, {
      type: 'set-editor-terrain-radius',
      radius: 96,
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(6, {
      type: 'set-editor-terrain-radius',
      radius: 160,
    })

    host.destroy()
  })

  it('exposes the selected absolute level and world-unit brush radius truthfully', () => {
    const snapshot = terrainSnapshot()
    const { root, host } = setup({
      ...snapshot,
      editorUi: {
        ...snapshot.editorUi,
        terrainBrush: { mode: 'level-2', radius: 48 },
      },
    })

    expect(
      root
        .querySelector('[data-terrain-brush="level-2"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('true')
    expect(
      root
        .querySelector('[data-terrain-brush="level-1"]')
        ?.getAttribute('aria-pressed'),
    ).toBe('false')
    expect(
      root
        .querySelector('[data-terrain-radius="48"]')
        ?.getAttribute('aria-label'),
    ).toBe('48 world-unit brush radius')
    expect(
      root.querySelector('[data-terrain-radius="48"]')?.textContent,
    ).toContain('48')

    host.destroy()
  })

  it('keeps the Kids Room water material labeled JUICE', () => {
    const snapshot = terrainSnapshot()
    const { root, host } = setup({
      ...snapshot,
      editor: { ...snapshot.editor, environmentId: 'kids-room' },
    })

    expect(root.querySelector('[data-terrain-brush="level-1"]')?.textContent)
      .toBe('LEVEL 1')
    expect(root.querySelector('[data-terrain-brush="level-2"]')?.textContent)
      .toBe('LEVEL 2')
    expect(root.querySelector('[data-terrain-brush="water"]')?.textContent)
      .toBe('JUICE')
    expect(root.querySelector('[data-terrain-brush="ground"]')?.textContent)
      .toBe('GROUND')

    host.destroy()
  })

  it('shows diagnostics for unsaved terrain edits', () => {
    const snapshot = terrainSnapshot()
    const tree = track.trees[0]
    if (!tree) throw new Error('Expected starter scenery')
    const { root, host } = setup({
      ...snapshot,
      editor: createEditorState(
        track.points,
        track.trees,
        track.start,
        {
          cellSize: 32,
          cells: [
            {
              column: Math.floor(tree.x / 32),
              row: Math.floor(tree.y / 32),
              kind: 'water',
            },
          ],
        },
      ),
    })

    expect(
      [...root.querySelectorAll('.diagnostic-message')].map(
        (message) => message.textContent,
      ),
    ).toContain('Scenery stands in water.')

    host.destroy()
  })

  it('keeps the tension slider mounted during adjustment and commits one final value', () => {
    const snapshot = terrainSnapshot()
    const { root, port, host } = setup({
      ...snapshot,
      editorUi: { ...snapshot.editorUi, tool: 'select', selectedPoint: 0 },
    })
    const slider = root.querySelector<HTMLInputElement>('[data-action="point-tension"]')
    expect(slider).not.toBeNull()
    if (!slider) throw new Error('Point tension slider missing')
    slider.value = '0.85'
    slider.dispatchEvent(new Event('input', { bubbles: true }))
    expect(root.contains(slider)).toBe(true)
    expect(port.dispatch).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'editor' }),
    )
    slider.dispatchEvent(new Event('change', { bubbles: true }))
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor',
      command: { type: 'set-point-tension', index: 0, tension: 0.85 },
    })
    host.destroy()
  })

  it('keeps editor targets at the mobile accessibility minimum', () => {
    const css = readFileSync('src/styles/components.css', 'utf8')
    const layoutCss = readFileSync('src/styles/layout.css', 'utf8')

    expect(css).toMatch(/\.tool-button[^}]*min-(?:height|block-size):\s*44px/)
    expect(css).toMatch(/\.surface-button[^}]*min-(?:height|block-size):\s*44px/)
    expect(css).toMatch(/\.editor-segmented-button\s*\{[^}]*min-block-size:\s*44px/)
    expect(layoutCss).toMatch(/\.race-controls\s*\{[^}]*position:\s*absolute/)
  })

})
