// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { raceShopAppearances } from '@/application/race/raceShopAppearance'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import { periodIds } from '@/domain/progression/quests'
import { createRaceHudCheckpoint } from '@/ui/screens/raceHudCues'
import { createHomeScreen } from '@/ui/screens/homeScreen'
import { ArcadeLauncher } from '@/ui/screens/arcadeLauncher'
import { arcadePreview } from '@/ui/playground/arcadePreview'
import { ArcadePanel } from '@/ui/playground/arcadePanel'
import { createArcadeStudio } from '@/ui/admin/arcadeStudio'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { showEditorMenu } from '@/ui/editor/showEditorMenu'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeBoard, ArcadeCard, ArcadeDraft } from '@/domain/playground/arcade'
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
function deferred<T>() {
  let resolve!: (value: T) => void
  let reject!: (reason?: unknown) => void
  const promise = new Promise<T>((accept, fail) => { resolve = accept; reject = fail })
  return { promise, resolve, reject }
}
function api() {
  return {
    publishedDrafts: async () => [], active: () => true, ranked: () => true, catalog: vi.fn(async (): Promise<readonly ArcadeCard[]> => [card]),
    opening: vi.fn(async (): Promise<{ level: typeof level; board: ArcadeBoard | null }> => ({ level, board })),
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

  it('explains the finish only on Coin Rush courses with a real finish line', () => {
    const course = starterLevel('coin-rush', 'grass')
    const preview = (track: typeof course.track) => arcadePreview('Rush', { ...course, track }, geometry).textContent
    const instruction = 'Cross the line with a coin to finish.'
    expect(preview(course.track)).toContain(instruction)
    expect(preview({ ...course.track, points: [] })).not.toContain(instruction)
    expect(preview({ ...course.track, routeKind: 'circuit' })).not.toContain(instruction)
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
    expect(client.opening).not.toHaveBeenCalled()
    action(home, 'home-arcade').click()
    action(home, 'home-arcade').click()
    await vi.waitFor(() => expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-arcade', card }))
    expect(port.dispatch).toHaveBeenCalledOnce()
    const panel = requireFixture(launcher.panel)
    const view = panel.show({ type: 'arcade', card }, port, geometry, noop)
    await vi.waitFor(() => expect(action(view.element, 'arcade-play').disabled).toBe(false))
    expect(view.element.querySelector('.cup-hero-podium-score')?.textContent).toBe('10.045s')
    expect(client.catalog).toHaveBeenCalledOnce()
    expect(client.opening).toHaveBeenCalledExactlyOnceWith(card, expect.any(AbortSignal))
    expect(client.course).not.toHaveBeenCalled()
    expect(client.board).not.toHaveBeenCalled()
    view.dispose()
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

  it('lets the selected course play while its standings are unavailable', async () => {
    const client = api()
    client.opening.mockResolvedValueOnce({ level, board: null })
    const panel = new ArcadePanel(client, [card])
    const port = controller()
    const view = panel.show({ type: 'arcade', card }, port, geometry, noop)
    const play = action(view.element, 'arcade-play')
    expect(play.disabled).toBe(true)
    await vi.waitFor(() => expect(view.element.textContent).toContain('Leaderboard unavailable.'))
    expect(play.disabled).toBe(false)
    play.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'play-arcade', card, level, car: menuState().preferences.car })
    expect(client.opening).toHaveBeenCalledOnce()
    expect(client.course).not.toHaveBeenCalled()
    expect(client.board).not.toHaveBeenCalled()
    view.dispose()
  })

  it('ignores a combined reply when the opening account changed', async () => {
    let active = true
    const client = { ...api(), active: () => active }
    const pending = deferred<Awaited<ReturnType<typeof client.opening>>>()
    client.opening.mockReturnValueOnce(pending.promise)
    const panel = new ArcadePanel(client, [card])
    const view = panel.show({ type: 'arcade', card }, controller(), geometry, noop)
    active = false
    pending.resolve({ level, board })
    await vi.waitFor(() => expect(view.element.dataset.check).toBe('expired'))
    expect(action(view.element, 'arcade-play').disabled).toBe(true)
    expect(view.element.querySelector('.cup-track-row')).toBeNull()
    view.dispose()
  })

  it('retains the Arcade car, refreshes its Race setup after Garage and keeps Tune and Appearance separate', async () => {
    const client = api()
    const panel = new ArcadePanel(client, [card, coins])
    const selection = { type: 'arcade' as const, card }
    const port = controller()
    const state = menuState()
    const view = panel.show(selection, port, geometry, noop)
    const garage = requireFixture(view.element.querySelector('.arcade-garage'))
    const tune = action(view.element, 'arcade-tune')
    const appearance = action(view.element, 'arcade-appearance')
    const car = action(view.element, 'car-green')
    expect(garage.querySelectorAll('.car-choice-tuning')).toHaveLength(4)
    expect(garage.textContent).not.toMatch(/blue|red|green|yellow|stock|SPD/i)
    expect([...car.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => stat.dataset.attribute))
      .toEqual(['speed', 'acceleration', 'handling', 'braking', 'offroad'])
    car.click()
    expect(car.getAttribute('aria-pressed')).toBe('true')
    expect(action(view.element, 'arcade-tune')).toBe(tune)
    expect(tune.getAttribute('aria-label')).toBe('Tune Rally hatch')
    expect(appearance.getAttribute('aria-label')).toBe('Appearance for Rally hatch')
    expect(port.dispatch).not.toHaveBeenCalled()
    tune.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'open-garage', returnTo: 'arcade', car: 'green' })
    view.dispose()

    const green = { speed: 9, acceleration: 5, handling: 3, braking: 4, offroad: 4 }
    const playerBuilds = { ...DEFAULT_PLAYER_BUILDS, green }
    const snapshot = () => ({ ...state, preferences: { ...state.preferences, playerBuilds },
      raceShopAppearances: { ...raceShopAppearances(state), green: { car: 'green', paint: 'silver', finish: 'matte' } } as const })
    const back = panel.show(selection, { ...port, snapshot }, geometry, noop)
    const selected = action(back.element, 'car-green')
    expect(selected.getAttribute('aria-pressed')).toBe('true')
    expect(selected.getAttribute('aria-label')).toBe('Rally hatch, Silver paint')
    expect([...selected.querySelectorAll<HTMLElement>('.car-tuning-stat')].map(stat => Number(stat.dataset.points)))
      .toEqual([9, 5, 3, 4, 4])
    action(back.element, 'arcade-appearance').click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'open-garage', returnTo: 'arcade', car: 'green', restoreTab: 'paint' })
    expect(port.dispatch).toHaveBeenCalledTimes(2)
    back.dispose()
    const restored = panel.show(selection, { ...port, snapshot }, geometry, noop)
    await vi.waitFor(() => expect(action(restored.element, 'arcade-play').disabled).toBe(false))
    action(restored.element, 'arcade-play').click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'play-arcade', card, level, car: 'green' })
    restored.dispose()
  })

  it('automatically verifies a completed run once across remount and gates replay until verification settles', async () => {
    const client = api()
    const request = deferred<typeof board & { best: typeof score }>()
    client.submit.mockReturnValue(request.promise)
    const panel = new ArcadePanel(client, [card, coins])
    const state = menuState()
    const port = { ...controller(), snapshot: () => ({ ...state, preferences: { ...state.preferences, car: 'red' as const } }) }
    const proof = { controls: [] }
    const selection = { type: 'arcade' as const, card, result: { remaining: 0, count: 1, collected: new Set<number>(), outcome: 'complete' as const }, proof }
    const view = panel.show(selection, port, geometry, noop)
    const play = action(view.element, 'arcade-play')
    expect(play.disabled).toBe(true)
    expect(action(view.element, 'close-dialog').disabled).toBe(true)
    expect(view.element.dataset.check).toBe('verifying')
    expect(view.element.querySelector('[data-action="play-precision-jump"]')).toBeNull()
    expect(view.element.textContent).not.toContain('Edit')
    await vi.waitFor(() => expect(client.submit).toHaveBeenCalledOnce())
    expect(view.element.querySelector('[data-action="arcade-submit"]')).toBeNull()
    expect(client.board).not.toHaveBeenCalled()
    expect(client.opening).not.toHaveBeenCalled()
    expect(play.disabled).toBe(true)
    expect(action(view.element, 'car-red').getAttribute('aria-pressed')).toBe('true')
    const changeCar = action(view.element, 'car-green')
    expect(changeCar.disabled).toBe(true)
    expect(action(view.element, 'arcade-tune').disabled).toBe(true)
    expect(action(view.element, 'arcade-appearance').disabled).toBe(true)
    changeCar.click()
    expect(action(view.element, 'car-red').getAttribute('aria-pressed')).toBe('true')
    view.dispose()
    const remounted = panel.show(selection, port, geometry, noop)
    expect(client.submit).toHaveBeenCalledOnce()
    expect(client.board).not.toHaveBeenCalled()
    expect(action(remounted.element, 'arcade-play').disabled).toBe(true)
    action(remounted.element, 'play-coin-rush').click()
    expect(port.dispatch).not.toHaveBeenCalled()
    request.resolve({
      revision: card.revision,
      entries: [{ name: 'Fast', mine: true, ...score }],
      best: score,
    })
    await vi.waitFor(() => expect(remounted.element.querySelector('.cup-rank-own')?.textContent).toContain('10.045s'))
    expect(action(remounted.element, 'car-red').getAttribute('aria-pressed')).toBe('true')
    expect(remounted.element.querySelectorAll('.cup-track-row')).toHaveLength(1)
    expect(remounted.element.querySelector('.cup-track-row')?.classList.contains('cup-rank-own')).toBe(true)
    expect(remounted.element.querySelectorAll('.cup-racer-score')).toHaveLength(1)
    expect(remounted.element.querySelectorAll('.cup-racer-car-art')).toHaveLength(1)
    expect(remounted.element.querySelectorAll('.cup-track-row .cup-leaderboard-avatar')).toHaveLength(1)
    expect(remounted.element.querySelector('.cup-hero-podium-score')?.textContent).toBe('10.045s')
    expect(remounted.element.querySelector('.cup-track-row')?.textContent).toContain('Fast')
    expect(remounted.element.querySelector('.cup-track-row')?.textContent).toContain('Rally hatch · Stock')
    expect(remounted.element.querySelector('.cup-track-row')?.textContent).toContain('10.045s')
    const replay = action(remounted.element, 'arcade-play')
    expect(replay.disabled).toBe(false)
    replay.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'play-arcade', card, level, car: 'red' })
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'open-arcade', card: coins })
    expect(client.submit).toHaveBeenCalledExactlyOnceWith(card, proof)
    remounted.dispose()
  })

  it('offers a retry after failure, permits exit, and does not retry when remounted', async () => {
    const client = api()
    const panel = new ArcadePanel(client, [card])
    const selection = { type: 'arcade' as const, card, result: { remaining: 0, count: 1, collected: new Set<number>(), outcome: 'complete' as const }, proof: { controls: [] } }
    client.submit.mockRejectedValueOnce(new Error('rejected'))
    const close = vi.fn()
    const firstDay = periodIds(Date.now()).daily
    const failed = panel.show(selection, controller(), geometry, close)
    await vi.waitFor(() => expect(action(failed.element, 'arcade-submit').textContent).toBe('Retry'))
    expect(client.submit).toHaveBeenCalledOnce()
    expect(action(failed.element, 'arcade-play').disabled).toBe(true)
    action(failed.element, 'close-dialog').click()
    expect(close).toHaveBeenCalledOnce()
    failed.dispose()
    const restored = panel.show(selection, controller(), geometry, noop)
    await vi.waitFor(() => expect(action(restored.element, 'arcade-submit').textContent).toBe('Retry'))
    expect(client.submit).toHaveBeenCalledOnce()
    action(restored.element, 'arcade-submit').click()
    await vi.waitFor(() => expect(restored.element.querySelector('.cup-rank-own')?.textContent).toContain('Your best'))
    expect(restored.element.dataset.check).toBe('verified')
    expect(client.submit).toHaveBeenCalledTimes(2)
    expect(client.submit).toHaveBeenNthCalledWith(2, card, selection.proof, firstDay)
    restored.dispose()
  })

  it('keeps a second failed verification retryable and hides old results after an account change', async () => {
    let active = true
    const client = { ...api(), active: () => active }
    const request = deferred<typeof board & { best: typeof score }>()
    client.submit.mockRejectedValueOnce(new Error('offline')).mockRejectedValueOnce(new Error('offline')).mockReturnValue(request.promise)
    const panel = new ArcadePanel(client, [card])
    const view = panel.show({ type: 'arcade', card, proof: {} }, controller(), geometry, noop)
    await vi.waitFor(() => expect(view.element.dataset.check).toBe('failed'))
    action(view.element, 'arcade-submit').click()
    await vi.waitFor(() => expect(view.element.dataset.check).toBe('failed'))
    action(view.element, 'arcade-submit').click()
    expect(client.submit).toHaveBeenCalledTimes(3)
    active = false
    request.resolve({ ...board, best: score })
    await vi.waitFor(() => expect(view.element.dataset.check).toBe('expired'))
    expect(view.element.querySelector('.cup-track-row')).toBeNull()
    expect(view.element.querySelector('[data-action="arcade-submit"]')).toBeNull()
    expect(action(view.element, 'close-dialog').disabled).toBe(false)
    view.dispose()
  })

  it('shows an off-list verified best once in the returned standings', async () => {
    const client = api()
    const panel = new ArcadePanel(client, [card])
    const best = { ...score, timeMs: 9000 }
    client.submit.mockResolvedValue({ ...board, best })
    const view = panel.show({ type: 'arcade', card, result: { remaining: 0, count: 1, collected: new Set<number>(), outcome: 'complete' }, proof: { controls: [] } }, controller(), geometry, noop)
    await vi.waitFor(() => expect(view.element.querySelectorAll('.cup-rank-own')).toHaveLength(1))
    expect(view.element.querySelectorAll('.cup-track-row')).toHaveLength(2)
    expect(view.element.querySelectorAll('.cup-racer-score')).toHaveLength(2)
    expect(view.element.querySelector('.cup-rank-own')?.textContent).toContain('9.000s')
    expect(view.element.textContent?.match(/9\.000s/g)).toHaveLength(1)
    view.dispose()
  })

  it('lets guests play without score submission and offers Arcade pause actions', async () => {
    const client = { ...api(), ranked: () => false }
    const panel = new ArcadePanel(client, [card])
    const view = panel.show({ type: 'arcade', card, proof: {} }, controller(), geometry, noop)
    await vi.waitFor(() => expect(view.element.textContent).toContain('Sign in to post'))
    expect(view.element.querySelector('[data-action="arcade-submit"]')).toBeNull()
    await vi.waitFor(() => expect(action(view.element, 'arcade-play').disabled).toBe(false))
    expect(client.submit).not.toHaveBeenCalled()
    const pause = createPauseModal({ arcade: true, resume: noop, restart: noop, abandon: noop, options: noop })
    expect(action(pause, 'abandon-race').textContent).toBe('BACK TO ARCADE')
    view.dispose()
  })

  it('does not submit a completed result without proof', async () => {
    const client = api()
    const panel = new ArcadePanel(client, [card])
    const view = panel.show({ type: 'arcade', card, result: { remaining: 0, count: 1, collected: new Set<number>(), outcome: 'complete' } }, controller(), geometry, noop)
    await vi.waitFor(() => expect(action(view.element, 'arcade-play').disabled).toBe(false))
    expect(client.submit).not.toHaveBeenCalled()
    expect(client.opening).toHaveBeenCalledOnce()
    expect(client.board).not.toHaveBeenCalled()
    view.dispose()
  })
})
