// @vitest-environment jsdom
import type { PlaygroundStore, SavedPlayground } from '@/application/ports/playgroundStore'
import { describe, expect, it, vi } from 'vitest'
import { menuState } from '../../qa/visual/menus/fixtures'
import { PlaygroundPanel } from '@/ui/playground/panel'
import { PlaygroundWorkshop } from '@/application/playground/workshop'
import { starterLevel } from '@/domain/playground/levels'
import { MAX_COINS } from '@/domain/playground/model'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { requireFixture } from '../fixtures/requireFixture'

function editor(store?: PlaygroundStore) {
  const state = menuState()
  const controller = { dispatch: vi.fn(), snapshot: () => state }
  const panel = new PlaygroundPanel(store)
  const geometry = new TrackGeometryService()
  const track = { ...requireFixture(state.currentTrack), points: [] }
  const view = panel.show(track, undefined, controller, geometry)
  const control = (action: string) => requireFixture(view.element.querySelector<HTMLButtonElement>(`[data-action="play-${action}"]`))
  return { view, panel, controller, geometry, track, control }
}

describe('Playground objective editor', () => {
  it('opens playable starters even on a blank draft, preserves independent changes and starts the chosen game', () => {
    const { view, controller, track, control } = editor()
    const fuse = requireFixture(view.element.querySelector<HTMLInputElement>('input[aria-label="Fuse"]'))
    fuse.value = '9'
    fuse.dispatchEvent(new Event('change'))
    control('coin-rush').click()
    const count = () => view.element.querySelectorAll('[data-play="coin"]').length
    const initial = count()
    expect(initial).toBeGreaterThan(1)
    control('clear').click()
    expect(control('start').disabled).toBe(true)
    control('undo').click()
    expect(count()).toBe(initial)
    control('redo').click()
    expect(count()).toBe(0)
    control('precision-jump').click()
    expect(view.element.querySelector('[data-play="target"]')).toBeTruthy()
    expect(control('start').disabled).toBe(false)
    control('time-bomb').click()
    control('start').click()
    expect(controller.dispatch).toHaveBeenCalledWith(expect.objectContaining({ type: 'test-drive-editor',
      playground: expect.objectContaining({ rules: expect.objectContaining({ seconds: 9, kind: 'time-bomb' }) }) }))
    expect(track.points).toHaveLength(0)
    view.dispose()
  })

  it('sets the initial fuse and each checkpoint grant from the shared section map', () => {
    const { view, controller, control } = editor()
    const field = requireFixture(view.element.querySelector<HTMLInputElement>('#play-seconds'))
    const enter = (seconds: number) => {
      field.value = String(seconds)
      field.dispatchEvent(new Event('change'))
    }
    const navigate = (direction: string) => requireFixture(view.element.querySelector<HTMLButtonElement>(`[data-action="analysis-${direction}"]`)).click()
    const path = () => view.element.querySelector('.sector-map-highlight')?.getAttribute('d')
    const initial = path()
    expect(view.element.textContent).toContain('Start → CP 1')
    enter(7)
    navigate('next')
    expect(view.element.textContent).toContain('CP 1 → CP 2')
    expect(path()).not.toEqual(initial)
    enter(12)
    control('undo').click()
    expect(field.value).toBe('5')
    control('redo').click()
    expect(field.value).toBe('12')
    navigate('previous')
    expect(field.value).toBe('7')
    navigate('previous')
    expect(view.element.textContent).toContain('CP 3 → Finish')
    enter(300)
    expect(control('start').disabled).toBe(true)
    enter(8)
    expect(view.element.textContent).toContain('32 s total')
    control('start').click()
    expect(controller.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      playground: expect.objectContaining({ rules: { kind: 'time-bomb', seconds: 7, bonus: 5, gateSeconds: [12, 5, 8] } }),
    }))
    view.dispose()
  })

  it.each(['coin-rush', 'precision-jump'])('accepts whole seconds for %s and retains the chosen timer across edits', kind => {
    const { view, controller, control } = editor()
    control(kind).click()
    const field = requireFixture(view.element.querySelector<HTMLInputElement>('#play-seconds'))
    expect(field.value).toBe('60')
    for (const value of ['1', '300', '0', '301', '2.5', '']) {
      field.value = value
      field.dispatchEvent(new Event('change'))
      expect(field.value).toBe(value === '1' ? '1' : '300')
    }
    if (kind === 'coin-rush') {
      control('clear').click()
      expect(field.value).toBe('300')
      control('undo').click()
    }
    control('start').click()
    expect(controller.dispatch).toHaveBeenCalledWith(expect.objectContaining({
      playground: expect.objectContaining({ rules: expect.objectContaining({ kind, seconds: 300 }) }),
    }))
    view.dispose()
  })

  it('shows the outcome with a retry action and offers a way back to the editor', () => {
    const { panel, view, track, controller, geometry } = editor()
    view.dispose()
    const done = panel.show(track, { outcome: 'timeout', remaining: 0, collected: new Set(), count: 1 }, controller, geometry)
    expect(done.element.textContent).toContain('Boom!')
    expect(done.element.textContent).toContain('Play again')
    done.element.querySelector<HTMLButtonElement>('[data-action="play-editor"]')?.click()
    expect(controller.dispatch).toHaveBeenCalledWith({ type: 'close-overlay' })
    done.dispose()
  })

  it('keeps coin edits bounded, erases the closest coin, and invalidates redo after a new edit', () => {
    const workshop = new PlaygroundWorkshop()
    workshop.kind = 'coin-rush'
    const { track } = starterLevel('coin-rush', 'cityscape')
    const draft = workshop.open(track, new TrackGeometryService())
    for (let i = 0; i < MAX_COINS; i++) draft.place({ x: i * 100, y: 0 }, 5)
    expect(draft.place({ x: 2, y: 500 }, 5)).toContain('Limit')
    draft.place({ x: 96, y: 0 }, 5)
    if (draft.level.rules.kind !== 'coin-rush') throw new Error('Wrong objective type')
    expect(draft.level.rules.coins).not.toContainEqual({ x: 100, y: 0 })
    draft.history(false)
    expect(draft.canRedo).toBe(true)
    draft.place({ x: 0, y: 0 }, 5)
    expect(draft.canRedo).toBe(false)
    expect(track).not.toHaveProperty('rules')
  })
})

function deviceStore() {
  const items = new Map<string, SavedPlayground>()
  const store: PlaygroundStore = {
    list: async () => [...items.values()],
    create: async (name, level) => {
      const item = { id: String(items.size + 1), name, level, createdAt: 1 }
      items.set(item.id, item)
      return item
    },
    remove: async id => { items.delete(id) },
  }
  return { store, items }
}

describe('My levels', () => {
  it('saves a copy and reopens the same course in a new editor without touching the active track', async () => {
    const { store, items } = deviceStore()
    const first = editor(store)
    first.control('coin-rush').click()
    first.control('library').click()
    const input = requireFixture(first.view.element.querySelector<HTMLInputElement>('#play-level-name'))
    await vi.waitFor(() => expect(first.control('back').disabled).toBe(false))
    input.value = '  Sunset  '
    input.dispatchEvent(new Event('input'))
    first.control('save').click()
    await vi.waitFor(() => expect(first.view.element.textContent).toContain('Saved · Sunset'))
    first.control('clear').click()
    first.view.dispose()
    const second = editor(store)
    second.control('library').click()
    await vi.waitFor(() => expect(second.view.element.textContent).toContain('Sunset'))
    second.control('load').click()
    expect(second.view.element.querySelectorAll('[data-play=coin]')).toHaveLength(5)
    second.control('start').click()
    expect(second.controller.dispatch).toHaveBeenCalledWith({ type: 'test-drive-editor', playground: items.get('1')?.level })
    expect(second.track.points).toHaveLength(0)
    second.view.dispose()
  })

  it('requires confirmation to remove a local level and preserves the draft', async () => {
    const { store, items } = deviceStore()
    await store.create('Hill', starterLevel('precision-jump', 'desert'))
    const { view, control, track } = editor(store)
    control('library').click()
    await vi.waitFor(() => expect(view.element.textContent).toContain('Hill'))
    control('delete').click()
    control('cancel-delete').click()
    expect(items.size).toBe(1)
    control('delete').click()
    control('confirm-delete').click()
    await vi.waitFor(() => expect(view.element.textContent).toContain('No saved levels'))
    expect(items.size).toBe(0)
    control('back').click()
    expect(track.points).toHaveLength(0)
    view.dispose()
  })
})
