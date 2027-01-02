// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { HomeRacerMotion } from '@/ui/screens/homeRacerMotion'
import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import { loadPublishedRacerRig } from '@/infrastructure/publishedRacerRig'
import { createRacerRigPlayback } from '@/presentation/racerMotion/layeredRigPlayback'
import type { LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

vi.mock('@/presentation/homeRacerRig', () => ({ homeRacerRigSource: vi.fn() }))
vi.mock('@/infrastructure/publishedRacerRig', () => ({ loadPublishedRacerRig: vi.fn() }))
vi.mock('@/presentation/racerMotion/layeredRigPlayback', () => ({ createRacerRigPlayback: vi.fn() }))

const source = { kind: 'bundled', key: 'src/assets/avatars/s1-blue-legendary.webp' } as const
const artwork = { key: source.key, url: 'https://game.example/racer.webp' }
const pkg: LayeredRigPackage = { manifest: { format: 'wheeligans-wheelrig', version: 1, source: {
  width: 100, height: 200, key: artwork.key, image: 'original.webp', sha256: 'a'.repeat(64),
}, layers: [] }, files: [] }
const player = { tap: vi.fn(), dispose: vi.fn(), setPaused: vi.fn(), present: vi.fn(() => true) }
let motion: HomeRacerMotion

function deferred<T>() {
  let resolve: (value: T) => void = () => { throw new Error('Deferred fixture was not initialized') }
  const promise = new Promise<T>(done => { resolve = done })
  return { promise, resolve }
}

function mount(owner = 'player', scale = '.7') {
  const screen = document.createElement('section')
  screen.dataset.screen = 'home'
  const image = document.createElement('img')
  image.className = 'home-racer-avatar'
  image.src = artwork.url
  image.style.setProperty('--avatar-scale', scale)
  Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 200 } })
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0,
    right: 100, bottom: 200, width: 100, height: 200, toJSON: () => ({}) })
  screen.append(image)
  document.body.replaceChildren(screen)
  motion.show(screen, undefined, owner)
  return { screen, image }
}

beforeEach(() => {
  vi.resetAllMocks()
  player.present.mockReturnValue(true)
  motion = new HomeRacerMotion()
  vi.stubGlobal('WebGLRenderingContext', class {})
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  vi.mocked(homeRacerRigSource).mockReturnValue(source)
  vi.mocked(loadPublishedRacerRig).mockResolvedValue({ pkg, artwork, sourceSha256: undefined })
  vi.mocked(createRacerRigPlayback).mockResolvedValue(player)
})
afterEach(() => {
  motion.clear()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('replaces the art visually only after playback is ready and routes taps without intercepting buttons', async () => {
  motion.enterGame()
  const { screen, image } = mount()
  expect(image.dataset.rigReady).toBeUndefined()
  await vi.waitFor(() => expect(image.dataset.rigReady).toBe(''))
  const canvas = screen.querySelector('canvas')
  expect(canvas?.style.getPropertyValue('--avatar-scale')).toBe('.7')
  expect(canvas?.hidden).toBe(false)
  screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 100, bubbles: true }))
  const button = document.createElement('button')
  screen.append(button)
  button.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 100, bubbles: true }))
  screen.dispatchEvent(new MouseEvent('click', { clientX: 200, clientY: 100, bubbles: true }))
  expect(player.tap).toHaveBeenCalledTimes(1)
  motion.clear()
  expect(canvas?.isConnected).toBe(false)
  expect(image.dataset.rigReady).toBeUndefined()
  expect(player.dispose).toHaveBeenCalled()
})

it('pauses for placement mode, mirrors placement and resumes without moving the image', async () => {
  motion.enterGame()
  const { screen, image } = mount()
  await vi.waitFor(() => expect(image.dataset.rigReady).toBe(''))
  screen.classList.add('avatar-placement-active')
  image.style.setProperty('--avatar-scale', '.5')
  await vi.waitFor(() => expect(screen.querySelector('canvas')?.hidden).toBe(true))
  expect(player.setPaused).toHaveBeenLastCalledWith(true)
  screen.classList.remove('avatar-placement-active')
  await vi.waitFor(() => expect(screen.querySelector('canvas')?.hidden).toBe(false))
  expect(screen.querySelector('canvas')?.style.getPropertyValue('--avatar-scale')).toBe('.5')
  expect(player.setPaused).toHaveBeenLastCalledWith(false)
})

it('retains original art on unpublished, invalid or unavailable rigs', async () => {
  vi.mocked(loadPublishedRacerRig).mockResolvedValue(undefined)
  const { screen, image } = mount()
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalled())
  expect(screen.querySelector('canvas')).toBeNull()
  expect(image.dataset.rigReady).toBeUndefined()
  expect(createRacerRigPlayback).not.toHaveBeenCalled()
})

it('aborts late loading when Home closes', async () => {
  let resolve: (rig: Awaited<ReturnType<typeof loadPublishedRacerRig>>) => void = () => { throw new Error('No pending request') }
  vi.mocked(loadPublishedRacerRig).mockImplementation(() => new Promise(done => { resolve = done }))
  const { screen } = mount()
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalled())
  motion.clear()
  resolve({ pkg, artwork, sourceSha256: undefined })
  await Promise.resolve()
  expect(createRacerRigPlayback).not.toHaveBeenCalled()
  expect(screen.querySelector('canvas')).toBeNull()
})

it('does not download a rig when reduced motion is requested', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  expect(mount().screen.querySelector('canvas')).toBeNull()
  expect(loadPublishedRacerRig).not.toHaveBeenCalled()
})

it('hits the top-aligned contained artwork used by expanded dialogue', async () => {
  motion.enterGame()
  const { screen, image } = mount()
  image.style.objectPosition = 'center top'
  vi.mocked(image.getBoundingClientRect).mockReturnValue({ x: 0, y: 0, top: 0, left: 0,
    right: 100, bottom: 400, width: 100, height: 400, toJSON: () => ({}) })
  await vi.waitFor(() => expect(image.dataset.rigReady).toBe(''))
  screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 10 }))
  screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 300 }))
  expect(player.tap).toHaveBeenCalledTimes(1)
})

it('holds startup until the mounted rig draws its first frame without downloading it again', async () => {
  const firstFrame = deferred<typeof player>()
  vi.mocked(createRacerRigPlayback).mockReturnValue(firstFrame.promise)
  const { image } = mount()
  const ready = vi.fn()
  const startup = motion.prepareStartup().then(ready)

  await vi.waitFor(() => expect(createRacerRigPlayback).toHaveBeenCalledOnce())
  expect(loadPublishedRacerRig).toHaveBeenCalledOnce()
  expect(ready).not.toHaveBeenCalled()
  expect(image.dataset.rigReady).toBeUndefined()

  firstFrame.resolve(player)
  await startup
  expect(vi.mocked(createRacerRigPlayback).mock.calls[0]?.[3].initiallyPaused).toBe(true)
  expect(player.setPaused).toHaveBeenLastCalledWith(true)
  expect(image.dataset.rigReady).toBe('')
  motion.enterGame()
  expect(player.setPaused).toHaveBeenLastCalledWith(false)
  expect(player.dispose).not.toHaveBeenCalled()
})

it('waits for the current Home rig if account state replaces Home while loading', async () => {
  const oldRig = deferred<Awaited<ReturnType<typeof loadPublishedRacerRig>>>()
  const firstFrame = deferred<typeof player>()
  vi.mocked(loadPublishedRacerRig).mockReturnValueOnce(oldRig.promise)
  vi.mocked(createRacerRigPlayback).mockReturnValue(firstFrame.promise)
  const oldHome = mount()
  const ready = vi.fn()
  const startup = motion.prepareStartup().then(ready)
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalledOnce())

  const current = mount('other-player')
  expect(vi.mocked(loadPublishedRacerRig).mock.calls[0]?.[2].aborted).toBe(true)
  await vi.waitFor(() => expect(createRacerRigPlayback).toHaveBeenCalledOnce())
  expect(ready).not.toHaveBeenCalled()

  firstFrame.resolve(player)
  await startup
  expect(current.image.dataset.rigReady).toBe('')
  expect(oldHome.image.dataset.rigReady).toBeUndefined()
})

it('bounds the startup wait but finishes the same slow rig on the current Home', async () => {
  const fixture = { pkg, artwork, sourceSha256: undefined }
  const slowRig = deferred<typeof fixture>()
  vi.mocked(loadPublishedRacerRig).mockReturnValueOnce(slowRig.promise)
  const firstHome = mount()
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalledOnce())
  vi.useFakeTimers()
  const ready = vi.fn()
  const startup = motion.prepareStartup().then(ready)
  await vi.advanceTimersByTimeAsync(1500)
  expect(ready).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(3500)
  await startup

  const requestSignal = vi.mocked(loadPublishedRacerRig).mock.calls[0]?.[2]
  motion.enterGame()
  expect(requestSignal?.aborted).toBe(false)
  expect(firstHome.image.dataset.rigReady).toBeUndefined()
  expect(firstHome.screen.querySelector('canvas')).toBeNull()

  // Account refreshes must retain the in-flight request and latest placement.
  const refresh = mount('player', '.45')
  slowRig.resolve(fixture)
  await vi.advanceTimersByTimeAsync(0)
  expect(refresh.image.dataset.rigReady).toBe('')
  expect(refresh.screen.querySelector('canvas')?.style.getPropertyValue('--avatar-scale')).toBe('.45')
  expect(firstHome.image.dataset.rigReady).toBeUndefined()
  expect(loadPublishedRacerRig).toHaveBeenCalledOnce()
  expect(createRacerRigPlayback).toHaveBeenCalledOnce()
  expect(vi.mocked(createRacerRigPlayback).mock.calls[0]?.[3].initiallyPaused).toBe(false)
  expect(player.setPaused).toHaveBeenLastCalledWith(false)
  expect(player.dispose).not.toHaveBeenCalled()
})

it('skips startup waiting when there is no eligible Home rig', async () => {
  vi.mocked(homeRacerRigSource).mockReturnValue(undefined)
  expect(mount().screen.querySelector('canvas')).toBeNull()
  await expect(motion.prepareStartup()).resolves.toBeUndefined()
  expect(loadPublishedRacerRig).not.toHaveBeenCalled()
})

it('keeps a pending download across refreshes and binds the measured pose to the latest placement', async () => {
  const pending = deferred<Awaited<ReturnType<typeof loadPublishedRacerRig>>>()
  vi.mocked(loadPublishedRacerRig).mockReturnValueOnce(pending.promise)
  const initial = mount()
  const startup = motion.prepareStartup()
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalledOnce())
  const next = mount('player', '.45')
  pending.resolve({ pkg, artwork, sourceSha256: undefined })
  await startup
  const canvas = next.screen.querySelector('canvas')
  expect(canvas?.style.getPropertyValue('--avatar-scale')).toBe('.45')
  expect(initial.image.dataset.rigReady).toBeUndefined()
  motion.enterGame()
  const active = mount('player', '.6')
  expect(active.screen.querySelector('canvas')).toBe(canvas)
  expect(canvas?.style.getPropertyValue('--avatar-scale')).toBe('.6')
  expect(next.image.dataset.rigReady).toBeUndefined()
  next.screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 100 }))
  active.screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 100 }))
  expect(player.tap).toHaveBeenCalledOnce()
  expect(loadPublishedRacerRig).toHaveBeenCalledOnce()
  expect(createRacerRigPlayback).toHaveBeenCalledOnce()
})

it('releases the old canvas for a changed revision and drops playback on image fallback', async () => {
  vi.mocked(homeRacerRigSource).mockReturnValue({ kind: 'uploaded', id: 'champion', revision: 'a'.repeat(64) })
  const old = mount()
  await motion.prepareStartup()
  const previous = old.screen.querySelector('canvas')
  vi.mocked(homeRacerRigSource).mockReturnValue({ kind: 'uploaded', id: 'champion', revision: 'b'.repeat(64) })
  const current = mount()
  expect(player.dispose).toHaveBeenCalledOnce()
  await motion.prepareStartup()
  expect(loadPublishedRacerRig).toHaveBeenCalledTimes(2)
  expect(current.screen.querySelector('canvas')).not.toBe(previous)
  expect(current.image.dataset.rigReady).toBe('')
  current.image.src = '/fallback.webp'
  await vi.waitFor(() => expect(current.screen.querySelector('canvas')).toBeNull())
  expect(current.image.dataset.rigReady).toBeUndefined()
  expect(player.dispose).toHaveBeenCalledTimes(2)
})

it('resumes a first frame that finishes preparation after entry', async () => {
  const pending = deferred<typeof player>()
  vi.mocked(createRacerRigPlayback).mockReturnValueOnce(pending.promise)
  const { image } = mount()
  await vi.waitFor(() => expect(createRacerRigPlayback).toHaveBeenCalledOnce())
  motion.enterGame()
  expect(image.dataset.rigReady).toBeUndefined()
  pending.resolve(player)
  await vi.waitFor(() => expect(image.dataset.rigReady).toBe(''))
  expect(vi.mocked(createRacerRigPlayback).mock.calls[0]?.[3].initiallyPaused).toBe(true)
  expect(player.setPaused).toHaveBeenLastCalledWith(false)
  expect(player.dispose).not.toHaveBeenCalled()
})

it('disposes a late first frame if Home closes after entry', async () => {
  const pending = deferred<typeof player>()
  vi.mocked(createRacerRigPlayback).mockReturnValueOnce(pending.promise)
  const { image, screen } = mount()
  await vi.waitFor(() => expect(createRacerRigPlayback).toHaveBeenCalledOnce())
  motion.enterGame()
  motion.clear()
  pending.resolve(player)
  await vi.waitFor(() => expect(player.dispose).toHaveBeenCalledOnce())
  expect(image.dataset.rigReady).toBeUndefined()
  expect(screen.querySelector('canvas')).toBeNull()
})


it('presents the canvas after attachment and before the static fallback is hidden', async () => {
  const first = mount()
  player.present.mockImplementationOnce(() => {
    expect(first.screen.querySelector('canvas')?.isConnected).toBe(true)
    expect(first.image.dataset.rigReady).toBeUndefined()
    return true
  })
  await motion.prepareStartup()
  expect(first.image.dataset.rigReady).toBe('')
  expect(player.present).toHaveBeenCalledOnce()
  motion.enterGame()
  expect(player.present).toHaveBeenCalledTimes(2)
  const frozen = first.screen.querySelector('canvas')
  const next = mount()
  expect(next.screen.querySelector('canvas')).toBe(frozen)
  expect(player.present).toHaveBeenCalledTimes(3)
  expect(next.image.dataset.rigReady).toBe('')
  expect(createRacerRigPlayback).toHaveBeenCalledOnce()
})


it('keeps the static image visible if a prepared canvas cannot present after attachment', async () => {
  const { image, screen } = mount()
  player.present.mockImplementationOnce(() => {
    const options = vi.mocked(createRacerRigPlayback).mock.calls[0]?.[3]
    options?.onError(new Error('Canvas presentation failed'))
    return false
  })
  await motion.prepareStartup()
  expect(image.dataset.rigReady).toBeUndefined()
  expect(screen.querySelector('canvas')).toBeNull()
  expect(player.dispose).toHaveBeenCalledOnce()
})
