// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { bindHomeRacerMotion } from '@/ui/screens/homeRacerMotion'
import { homeRacerRigSource } from '@/presentation/homeRacerRig'
import { loadPublishedRacerRig } from '@/infrastructure/publishedRacerRig'
import { createRacerRigPlayback } from '@/presentation/racerMotion/layeredRigPlayback'
import type { LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

vi.mock('@/presentation/homeRacerRig', () => ({ homeRacerRigSource: vi.fn() }))
vi.mock('@/infrastructure/publishedRacerRig', () => ({ loadPublishedRacerRig: vi.fn() }))
vi.mock('@/presentation/racerMotion/layeredRigPlayback', () => ({ createRacerRigPlayback: vi.fn() }))

const source = { kind: 'bundled', key: 'src/assets/avatars/s1-blue-legendary.webp' } as const
const state = { overlay: { type: 'none' } } as const
const artwork = { key: source.key, url: 'https://game.example/racer.webp' }
const pkg: LayeredRigPackage = { manifest: { format: 'wheeligans-wheelrig', version: 1, source: {
  width: 100, height: 200, key: artwork.key, image: 'original.webp', sha256: 'a'.repeat(64),
}, layers: [] }, files: [] }
const player = { tap: vi.fn(), dispose: vi.fn(), setPaused: vi.fn() }
const stops: Array<() => void> = []

function mount() {
  const screen = document.createElement('section')
  const image = document.createElement('img')
  image.className = 'home-racer-avatar'
  image.src = artwork.url
  image.style.setProperty('--avatar-scale', '.7')
  Object.defineProperties(image, { naturalWidth: { value: 100 }, naturalHeight: { value: 200 } })
  vi.spyOn(image, 'getBoundingClientRect').mockReturnValue({ x: 0, y: 0, top: 0, left: 0,
    right: 100, bottom: 200, width: 100, height: 200, toJSON: () => ({}) })
  screen.append(image)
  document.body.append(screen)
  const stop = bindHomeRacerMotion(screen, state)
  if (stop) stops.push(stop)
  return { screen, image, stop }
}

beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('WebGLRenderingContext', class {})
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  vi.mocked(homeRacerRigSource).mockReturnValue(source)
  vi.mocked(loadPublishedRacerRig).mockResolvedValue({ pkg, artwork, sourceSha256: undefined })
  vi.mocked(createRacerRigPlayback).mockResolvedValue(player)
})
afterEach(() => {
  for (const stop of stops.splice(0)) stop()
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it('replaces the art visually only after playback is ready and routes taps without intercepting buttons', async () => {
  const { screen, image, stop } = mount()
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
  stop?.()
  expect(canvas?.isConnected).toBe(false)
  expect(image.dataset.rigReady).toBeUndefined()
  expect(player.dispose).toHaveBeenCalled()
})

it('pauses for placement mode, mirrors placement and resumes without moving the image', async () => {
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
  const { screen, stop } = mount()
  await vi.waitFor(() => expect(loadPublishedRacerRig).toHaveBeenCalled())
  stop?.()
  resolve({ pkg, artwork, sourceSha256: undefined })
  await Promise.resolve()
  expect(createRacerRigPlayback).not.toHaveBeenCalled()
  expect(screen.querySelector('canvas')).toBeNull()
})

it('does not download a rig when reduced motion is requested', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  expect(mount().stop).toBeUndefined()
  expect(loadPublishedRacerRig).not.toHaveBeenCalled()
})

it('hits the top-aligned contained artwork used by expanded dialogue', async () => {
  const { screen, image } = mount()
  image.style.objectPosition = 'center top'
  vi.mocked(image.getBoundingClientRect).mockReturnValue({ x: 0, y: 0, top: 0, left: 0,
    right: 100, bottom: 400, width: 100, height: 400, toJSON: () => ({}) })
  await vi.waitFor(() => expect(image.dataset.rigReady).toBe(''))
  screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 10 }))
  screen.dispatchEvent(new MouseEvent('click', { clientX: 50, clientY: 300 }))
  expect(player.tap).toHaveBeenCalledTimes(1)
})
