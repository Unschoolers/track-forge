// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRaceHudCheckpoint } from '@/ui/screens/raceHudCues'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { ArcadeLauncher } from '@/ui/screens/arcadeLauncher'
import { ArcadePanel } from '@/ui/playground/arcadePanel'
import { createArcadeStudio } from '@/ui/admin/arcadeStudio'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { showEditorMenu } from '@/ui/editor/showEditorMenu'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeCard, ArcadeDraft } from '@/domain/playground/arcade'
import { menuCloud } from '../../qa/visual/menus/cloudFixture'
import { menuState, noop } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const card: ArcadeCard = { name: 'Fuse Alley', revision: 'live1', kind: 'time-bomb' }
const draft: ArcadeDraft = { name: 'Gate Shift', revision: 'draft2', kind: 'time-bomb', createdAt: 1 }
const coins: ArcadeDraft = { name: 'Rush', revision: 'draft3', kind: 'coin-rush', createdAt: 2 }
const driver = { userId: 'player', accountKind: 'registered', progress: null } as const
const level = starterLevel(card.kind, 'grass')
const geometry = new TrackGeometryService()
const controller = () => ({ snapshot: menuState, dispatch: vi.fn(), subscribe: () => noop })
const score = { car: 'green' as const, timeMs: 10045, distance: 0, count: 0 }
const board = { revision: card.revision, entries: [{ name: 'Fast', mine: false, ...score }] }
function action(node: HTMLElement, id: string) {
  return requireFixture(node.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}
function api() {
  return {
    publishedDrafts: async () => [], active: () => true, ranked: () => true, catalog: vi.fn(async (): Promise<readonly ArcadeCard[]> => [card]),
    course: vi.fn(async () => level), board: vi.fn(async () => board), stage: vi.fn(async () => draft),
    submit: vi.fn(async () => ({ ...board, best: score })),
  }
}

it('offers only automatic recovery for a missed Arcade gate', () => {
  expect(createRaceHudCheckpoint(noop, true).element.querySelector('button')).toBeNull()
  expect(action(createRaceHudCheckpoint(noop).element, 'reset-checkpoint')).toBeTruthy()
})

describe('Arcade publishing', () => {
  it('keeps a single editor with no separate Playground entry for any account', () => {
    const state = { ...menuState(), playgroundAuthor: true as const }
    const port = { ...controller(), snapshot: () => state }
    const actions = { close: noop, share: noop }
    for (const current of [state, menuState()]) {
      const modal = showEditorMenu(current, port, actions)
      expect(modal.querySelector('[data-action="editor-playground"]')).toBeNull()
      expect(action(modal, 'menu-save')).toBeTruthy()
      expect(modal.querySelector('[data-action="menu-route-kind"]')).toBeTruthy()
    }
  })

  it.each(['time-bomb', 'coin-rush', 'precision-jump'] as const)('keeps Environment but removes Route type for %s', kind => {
    const state = menuState()
    const editor = { ...state.editor, objectives: starterLevel(kind, 'grass').rules }
    const modal = showEditorMenu({ ...state, editor, playgroundAuthor: true }, controller(), { close: noop, share: noop })
    expect(modal.querySelector('[data-action="menu-route-kind"]')).toBeNull()
    expect(modal.querySelector('[data-action="menu-environment"]')).toBeTruthy()
  })

  it('filters private drafts by type, previews, confirms replacement and separately confirms withdrawal', async () => {
    const catalog = { live: [card], drafts: [draft, coins] }
    const request = vi.fn(async (_body?: Record<string, unknown>, route?: string) => route?.includes('?') ? { ...draft, level } : catalog)
    const studio = createArcadeStudio(request)
    expect(studio.element.textContent).toContain('New Track → Point to point')
    expect(studio.element.textContent).toContain('More filters → Published')
    await studio.refresh()
    const slot = () => requireFixture(studio.element.querySelector<HTMLElement>('[data-kind="time-bomb"]'))
    const picker = requireFixture(slot().querySelector('select'))
    expect(picker.options).toHaveLength(2)
    expect(picker.textContent).not.toContain(coins.name)
    picker.value = draft.revision
    picker.dispatchEvent(new Event('change'))
    expect(action(slot(), 'arcade-publish').disabled).toBe(true)
    await vi.waitFor(() => expect(slot().querySelector('.play-map')).toBeTruthy())
    action(slot(), 'arcade-publish').click()
    expect(slot().textContent).toContain('fresh leaderboard')
    expect(request).toHaveBeenCalledTimes(2)
    action(slot(), 'arcade-confirm').click()
    expect(request).toHaveBeenCalledWith({ action: 'publish', kind: card.kind, expectedRevision: card.revision, draft: draft.revision }, 'arcade')
    await vi.waitFor(() => expect(studio.element.textContent).toContain('Time Bomb published'))
    action(slot(), 'arcade-unpublish').click()
    action(slot(), 'arcade-cancel').click()
    expect(request).toHaveBeenCalledTimes(3)
    action(slot(), 'arcade-unpublish').click()
    action(slot(), 'arcade-confirm').click()
    expect(request).toHaveBeenLastCalledWith({ action: 'unpublish', kind: card.kind, expectedRevision: card.revision }, 'arcade')
    studio.suspend()
    await Promise.resolve()
    expect(studio.element.querySelector('.arcade-studio-slot')).toBeNull()
  })
})

describe('Arcade play', () => {
  it('selects Arcade on Home and only opens games through the primary action', async () => {
    const client = api()
    const cloud = { ...menuCloud(driver), arcade: async () => client }
    const launcher = new ArcadeLauncher()
    const port = controller()
    const lobby = {}
    let stop: (() => void) | undefined
    const render = () => createHomeScreen(menuState(), {
      lobby, edit: noop, race: noop, raceAgain: noop, options: noop, nearby: noop, cup: noop,
      bindArcade: update => { stop = launcher.bind(update, cloud, port, menuState()) },
    })
    const home = render()
    expect(home.querySelector('[data-action="home-mode-arcade"]')).toBeNull()
    action(home, 'home-mode-multiplayer').click()
    await vi.waitFor(() => expect(home.querySelectorAll('.home-modes button')).toHaveLength(4))
    expect(action(home, 'home-mode-multiplayer').getAttribute('aria-pressed')).toBe('true')
    expect(action(home, 'home-mode-arcade').getAttribute('aria-pressed')).toBe('false')
    expect(action(home, 'home-arcade').closest('[hidden]')).toBeTruthy()
    action(home, 'home-mode-arcade').click()
    expect(home.querySelector('.home-modes [aria-pressed="true"]')).toBe(action(home, 'home-mode-arcade'))
    expect(home.querySelectorAll('.home-mode-panel:not([hidden])')).toHaveLength(1)
    expect(action(home, 'home-arcade').closest('[hidden]')).toBeNull()
    expect(action(home, 'home-arcade').textContent).toContain('Mini Games')
    expect(action(home, 'home-arcade').textContent).toContain('1 game available')
    expect(port.dispatch).not.toHaveBeenCalled()
    expect(client.course).not.toHaveBeenCalled()
    action(home, 'home-arcade').click()
    action(home, 'home-arcade').click()
    await vi.waitFor(() => expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-arcade', card }))
    expect(port.dispatch).toHaveBeenCalledOnce()
    stop?.()
    const restored = render()
    expect(action(restored, 'home-mode-arcade').getAttribute('aria-pressed')).toBe('true')
    expect(client.catalog).toHaveBeenCalledOnce()
    const primary = action(restored, 'home-arcade')
    client.catalog.mockResolvedValueOnce([card, coins])
    launcher.invalidate()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(primary.textContent).toContain('2 games available'))
    expect(action(restored, 'home-arcade')).toBe(primary)
    client.catalog.mockResolvedValueOnce([])
    launcher.invalidate()
    document.dispatchEvent(new Event('visibilitychange'))
    await vi.waitFor(() => expect(restored.querySelector('[data-action="home-mode-arcade"]')).toBeNull())
    expect(restored.querySelector('[data-action="home-arcade"]')).toBeNull()
    expect(action(restored, 'home-mode-solo').getAttribute('aria-pressed')).toBe('true')
    stop?.()
    expect(launcher.bind(noop, cloud, port, { ...menuState(), mode: 'race' })).toBeUndefined()
    expect(client.catalog).toHaveBeenCalledTimes(3)
  })

  it('only starts the published course, allows opt-in proof submission once and never exposes editing', async () => {
    const client = api()
    const panel = new ArcadePanel(client, [card, coins])
    const port = controller()
    const proof = { controls: [] }
    const view = panel.show({ type: 'arcade', card, proof }, port, geometry, noop)
    const play = action(view.element, 'arcade-play')
    expect(play.disabled).toBe(true)
    await vi.waitFor(() => expect(play.disabled).toBe(false))
    expect(view.element.querySelector('[data-action="play-precision-jump"]')).toBeNull()
    expect(view.element.textContent).not.toContain('Edit')
    expect(client.submit).not.toHaveBeenCalled()
    expect(view.element.textContent).toContain('Green · Stock')
    action(view.element, 'car-red').click()
    expect(view.element.querySelector('.arcade-garage')?.textContent).toContain('Red · Stock')
    const submit = action(view.element, 'arcade-submit')
    submit.click()
    submit.click()
    await vi.waitFor(() => expect(view.element.textContent).toContain('Your best · 10.045s'))
    expect(client.submit).toHaveBeenCalledExactlyOnceWith(card, proof)
    play.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'play-arcade', card, level, car: 'red' })
    action(view.element, 'play-coin-rush').click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-arcade', card: coins })
    view.dispose()
  })

  it('lets guests play without score submission and offers Arcade pause actions', async () => {
    const panel = new ArcadePanel({ ...api(), ranked: () => false }, [card])
    const view = panel.show({ type: 'arcade', card, proof: {} }, controller(), geometry, noop)
    await vi.waitFor(() => expect(view.element.textContent).toContain('Sign in to post'))
    expect(view.element.querySelector('[data-action="arcade-submit"]')).toBeNull()
    expect(action(view.element, 'arcade-play').disabled).toBe(false)
    const pause = createPauseModal({ arcade: true, resume: noop, restart: noop, abandon: noop, options: noop })
    expect(action(pause, 'abandon-race').textContent).toBe('BACK TO ARCADE')
    view.dispose()
  })
})
