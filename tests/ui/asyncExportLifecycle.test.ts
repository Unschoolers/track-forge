// @vitest-environment jsdom

import { createAppSnapshot } from '../fixtures/visualAppSnapshot'
import { describe, expect, it, vi } from 'vitest'
import { exportTrack, saveJsonFile, shareTrack } from '@/infrastructure/export/trackExport'
import { DomUiHost, type UiRuntime } from '@/ui/uiHost'
import { createUiControllerStub, createUiRuntime } from './uiRuntime'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { RaceSession } from '@/application/race/raceSession'

vi.mock('@/infrastructure/export/trackExport', () => ({
  exportTrack: vi.fn(),
  saveJsonFile: vi.fn(),
  shareTrack: vi.fn(),
}))

const track = createStarterTrack(asTrackId('async-export'), 10)
const state = createAppSnapshot(track, {
  mode: 'editor',
  overlay: { type: 'track-share', track, returnTo: { type: 'editor-menu' } },
})

function setup(snapshot = state, runtime: UiRuntime = createUiRuntime()) {
  const root = document.createElement('div')
  document.body.replaceChildren(root)
  const controller = createUiControllerStub(() => snapshot, () => () => undefined)
  const host = new DomUiHost(root, controller, runtime)
  host.mount()
  return { root, host, controller }
}

describe('async UI export teardown', () => {
  it('does not export when the shared track workflow succeeds', async () => {
    vi.mocked(exportTrack).mockClear()
    vi.mocked(shareTrack).mockResolvedValueOnce(true)
    const { root, host } = setup()
    root.querySelector<HTMLButtonElement>('[data-action="share-export"]')?.click()
    await Promise.resolve()
    expect(shareTrack).toHaveBeenCalledWith(track, expect.any(String), undefined)
    expect(exportTrack).not.toHaveBeenCalled()
    host.destroy()
  })
  it('does not reinsert a toast into an unmounted host when export finishes late', async () => {
    let finish: ((value: boolean) => void) | undefined
    vi.mocked(exportTrack).mockImplementationOnce(() =>
      new Promise(resolve => { finish = resolve }))
    vi.mocked(shareTrack).mockResolvedValueOnce(false)
    const { root, host } = setup()
    const exportButton = root.querySelector<HTMLButtonElement>('[data-action="share-export"]')
    if (!exportButton) throw new Error('Editor export button missing')
    exportButton.click()
    expect(shareTrack).toHaveBeenCalledWith(track, expect.any(String), undefined)
    await vi.waitFor(() => expect(finish).toBeDefined())
    expect(exportTrack).toHaveBeenCalledWith(track, undefined)

    host.destroy()
    finish?.(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(root.childElementCount).toBe(0)
  })

  it('ignores an export from a previous mount after the same host is remounted', async () => {
    let finish: ((value: boolean) => void) | undefined
    vi.mocked(exportTrack).mockImplementationOnce(() =>
      new Promise(resolve => { finish = resolve }))
    vi.mocked(shareTrack).mockResolvedValueOnce(false)
    const { root, host } = setup()
    const exportButton = root.querySelector<HTMLButtonElement>('[data-action="share-export"]')
    if (!exportButton) throw new Error('Editor export button missing')
    exportButton.click()
    await vi.waitFor(() => expect(finish).toBeDefined())

    host.destroy()
    host.mount()
    finish?.(true)
    await Promise.resolve()
    await Promise.resolve()
    expect(root.textContent).not.toContain('Track file saved.')
    host.destroy()
  })

  it('reports a rejected share and saves the same track while mounted', async () => {
    const failure = new Error('Native share unavailable')
    vi.mocked(exportTrack).mockClear()
    vi.mocked(exportTrack).mockResolvedValueOnce(true)
    vi.mocked(shareTrack).mockRejectedValueOnce(failure)
    const log = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const { root, host } = setup()
    try {
      root.querySelector<HTMLButtonElement>('[data-action="share-export"]')?.click()
      await vi.waitFor(() => expect(root.textContent).toContain('Track file saved.'))
      expect(exportTrack).toHaveBeenCalledExactlyOnceWith(track, undefined)
      expect(log).toHaveBeenCalledWith('Track Forge share failed:', failure)
    } finally {
      host.destroy()
      log.mockRestore()
    }
  })
})

it('saves an unfinished race and current performance from the pause menu without dispatching navigation', async () => {
  const runtime = createUiRuntime()
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: vi.fn(() => true), removeTrack: vi.fn(() => true) },
    random: { next: () => 0.5 }, feedback: runtime.feedback, geometry: runtime.geometry,
  })
  session.start(track, { car: 'blue', difficulty: 'normal', laps: 2 })
  session.setPaused(true)
  const performance = { timings: { frames: [[0, 16, 2, 1, 3]] } }
  vi.mocked(saveJsonFile).mockClear()
  vi.mocked(saveJsonFile).mockResolvedValueOnce(true)
  const { root, host, controller } = setup({ ...state, mode: 'race', paused: true, overlay: { type: 'pause' } }, {
    ...runtime, raceSession: session, frameDiagnostics: () => performance,
  })
  try {
    const exportButton = root.querySelector<HTMLButtonElement>('[data-action="export-race-diagnostics"]')
    expect(exportButton).not.toBeNull()
    exportButton?.click()
    await vi.waitFor(() => expect(root.textContent).toContain('Race replay file saved.'))
    const request = vi.mocked(saveJsonFile).mock.calls[0]?.[0]
    expect(request?.filename).toMatch(/^trackforge-race-/)
    expect(JSON.parse(request?.content ?? '')).toMatchObject({ formatVersion: 1, result: null, performance })
    expect(controller.dispatch).not.toHaveBeenCalled()
    expect(session.snapshot().state?.paused).toBe(true)
  } finally {
    host.destroy()
    session.destroy()
  }
})
