// @vitest-environment jsdom
import { expect, it, onTestFinished, vi } from 'vitest'
import template from '../../index.html?raw'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({ loadEnvironmentBitmapArt: async () => undefined }))
vi.mock('@/presentation/environments/sceneryBitmapArt', () => ({ loadSceneryBitmapArt: async () => undefined }))
vi.mock('@/presentation/vehicleBitmapArt', () => ({ loadVehicleBitmapArt: async () => undefined }))

it('keeps the title racer-free and Start hidden until Home preparation completes', async () => {
  const page = new DOMParser().parseFromString(template, 'text/html')
  document.body.replaceChildren(...page.body.children)
  const title = requireFixture(document.querySelector<HTMLElement>('#title-screen'))
  const start = requireFixture(title.querySelector<HTMLButtonElement>('#title-start'))
  const progress = requireFixture(title.querySelector<HTMLProgressElement>('#title-progress'))
  title.getAnimations = () => []
  vi.stubGlobal('matchMedia', () => ({ matches: true, removeEventListener: vi.fn() }))
  const observeTitle = vi.fn()
  const prepareStartupHomeRacer = async () => {
    // Detect a missing await even if the title was still covered at invocation.
    await Promise.resolve()
    observeTitle(title.dataset.state, progress.value, start.hidden, title.querySelector('.avatar-sticker, canvas'))
  }
  const enterGame = vi.fn()
  vi.doMock('@/main', () => ({
    gameReady: Promise.resolve(), hasStartupCloudSync: () => false, startupGraphicsQuality: 'low',
    prepareStartupRace: async (report: (fraction: number) => void) => report(1),
    prepareStartupHomeRacer, enterGame, hasStartupNotificationTap: async () => false,
  }))
  onTestFinished(() => {
    vi.doUnmock('@/main')
    vi.unstubAllGlobals()
    document.body.replaceChildren()
  })
  await import('@/boot')
  expect(observeTitle).toHaveBeenCalledExactlyOnceWith('loading', 95, true, null)
  expect(title.dataset.state).toBe('ready')
  expect(progress.value).toBe(100)
  expect(title.querySelector('.avatar-sticker, canvas')).toBeNull()
  expect(start.hidden).toBe(false)
  start.click()
  expect(enterGame).toHaveBeenCalledOnce()
})
