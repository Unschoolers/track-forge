// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createRaceHudCheckpoint } from '@/ui/screens/raceHudCues'
import { ArcadeLauncher } from '@/ui/screens/arcadeLauncher'
import { ArcadePanel } from '@/ui/playground/arcadePanel'
import { createArcadeStudio } from '@/ui/admin/arcadeStudio'
import { createPauseModal } from '@/ui/modals/pauseModal'
import { showEditorMenu } from '@/ui/editor/showEditorMenu'
import { PlaygroundPanel } from '@/ui/playground/panel'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeCard, ArcadeDraft } from '@/domain/playground/arcade'
import { menuCloud, unavailable } from '../../qa/visual/menus/cloudFixture'
import { menuState, noop } from '../../qa/visual/menus/fixtures'
import { requireFixture } from '../fixtures/requireFixture'

const card: ArcadeCard = { name: 'Fuse Alley', revision: 'live1', kind: 'time-bomb' }
const draft: ArcadeDraft = { name: 'Gate Shift', revision: 'draft2', kind: 'time-bomb', createdAt: 1 }
const coins: ArcadeDraft = { name: 'Rush', revision: 'draft3', kind: 'coin-rush', createdAt: 2 }
const driver = { userId: 'player', accountKind: 'registered', progress: null } as const
const level = starterLevel(card.kind, 'grass')
const geometry = new TrackGeometryService()
const controller = () => ({ snapshot: menuState, dispatch: vi.fn(), subscribe: () => noop })
const score = { timeMs: 10045, distance: 0, count: 0 }
const board = { revision: card.revision, entries: [{ name: 'Fast', mine: false, ...score }] }
function action(node: HTMLElement, id: string) {
  return requireFixture(node.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}
function api() {
  return {
    active: () => true, ranked: () => true, catalog: vi.fn(async (): Promise<readonly ArcadeCard[]> => [card]),
    course: vi.fn(async () => level), board: vi.fn(async () => board), stage: vi.fn(async () => draft),
    submit: vi.fn(async () => ({ ...board, best: score })),
  }
}

it('offers only automatic recovery for a missed Arcade gate', () => {
  expect(createRaceHudCheckpoint(noop, true).element.querySelector('button')).toBeNull()
  expect(action(createRaceHudCheckpoint(noop).element, 'reset-checkpoint')).toBeTruthy()
})

describe('Arcade publishing', () => {
  it('keeps the editor action off regular accounts and sends only an explicitly selected local copy', async () => {
    const state = { ...menuState(), playgroundAuthor: true as const }
    const port = { ...controller(), snapshot: () => state }
    const actions = { close: noop, share: noop, playground: noop }
    expect(showEditorMenu(menuState(), port, actions).querySelector('[data-action="editor-playground"]')).toBeNull()
    expect(action(showEditorMenu(state, port, actions), 'editor-playground')).toBeTruthy()
    const local = { id: '1', createdAt: 1, name: draft.name, level }
    const client = api()
    const panel = new PlaygroundPanel({ list: async () => [local], create: unavailable, remove: unavailable })
    const view = panel.show(level.track, undefined, port, geometry, { ...menuCloud(driver), arcade: async () => client })
    action(view.element, 'play-library').click()
    await vi.waitFor(() => expect(action(view.element, 'play-send')).toBeTruthy())
    expect(client.stage).not.toHaveBeenCalled()
    action(view.element, 'play-send').click()
    await vi.waitFor(() => expect(view.element.textContent).toContain('sent to Arcade Studio'))
    expect(client.stage).toHaveBeenCalledWith(local)
    view.dispose()
  })

  it('filters private drafts by type, previews, confirms replacement and separately confirms withdrawal', async () => {
    const catalog = { live: [card], drafts: [draft, coins] }
    const request = vi.fn(async (_body?: Record<string, unknown>, route?: string) => route?.includes('?') ? { ...draft, level } : catalog)
    const studio = createArcadeStudio(request)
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
  it('discovers published games on Home and never preloads levels or polls while driving', async () => {
    const client = api()
    const cloud = { ...menuCloud(driver), arcade: async () => client }
    const launcher = new ArcadeLauncher()
    const home = document.createElement('div')
    home.append(Object.assign(document.createElement('div'), { className: 'home-modes' }))
    const port = controller()
    client.catalog.mockResolvedValueOnce([])
    const leave = launcher.bind(home, cloud, port, menuState())
    await vi.waitFor(() => expect(client.catalog).toHaveBeenCalledOnce())
    expect(home.querySelector('button')).toBeNull()
    leave?.()
    launcher.invalidate()
    const stop = launcher.bind(home, cloud, port, menuState())
    await vi.waitFor(() => expect(action(home, 'home-arcade')).toBeTruthy())
    expect(client.course).not.toHaveBeenCalled()
    action(home, 'home-arcade').click()
    await vi.waitFor(() => expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-arcade', card }))
    stop?.()
    expect(launcher.bind(home, cloud, port, { ...menuState(), mode: 'race' })).toBeUndefined()
    expect(client.catalog).toHaveBeenCalledTimes(2)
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
    const submit = action(view.element, 'arcade-submit')
    submit.click()
    submit.click()
    await vi.waitFor(() => expect(view.element.textContent).toContain('Your best · 10.045s'))
    expect(client.submit).toHaveBeenCalledExactlyOnceWith(card, proof)
    play.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'play-arcade', card, level })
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
