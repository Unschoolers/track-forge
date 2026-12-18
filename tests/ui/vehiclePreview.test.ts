// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { bundledStudioSkins } from '@/domain/contentStudio/catalog'

const { draw, createTrack } = vi.hoisted(() => ({ draw: vi.fn(), createTrack: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/trackPreview', () => ({ createStudioTrackPreview: createTrack }))
vi.mock('@/presentation/vehicleBitmapArt', () => {
  const image = document.createElement('img')
  const adapter = { bitmap: () => image, bounds: () => ({ x: -25, y: -10, width: 50, height: 20 }) }
  return { loadVehicleBitmapArt: async () => {}, vehicleBitmapBounds: () => adapter.bounds(), SEASONAL_VEHICLE_ART: { 'yellow:vintage': adapter, 'green:monster-truck': adapter } }
})
vi.mock('@/presentation/vehicleArtwork', async importOriginal => {
  const actual = await importOriginal<typeof import('@/presentation/vehicleArtwork')>()
  return { ...actual, drawVehicleArtworkOnCanvas: draw }
})
import { nearestLightMarker } from '@/ui/admin/contentStudio/lightAlignment'
import { createStudioVehiclePreview } from '@/ui/admin/contentStudio/vehiclePreview'

afterEach(() => { document.body.replaceChildren(); vi.restoreAllMocks(); draw.mockClear(); createTrack.mockReset() })
it('renders artwork, adjusts lights by pointer and keyboard, and preserves controls on updates', async () => {
  const context = { clearRect: vi.fn(), fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(), arc: vi.fn(), fill: vi.fn(), stroke: vi.fn() }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D)
  const content = bundledStudioSkins()[0]
  if (!content) throw new Error('Missing bundled artwork')
  const onLightsChange = vi.fn()
  const preview = createStudioVehiclePreview(content, { onLightsChange }); document.body.append(preview)
  await vi.waitFor(() => expect(draw).toHaveBeenCalled())
  preview.querySelector<HTMLButtonElement>('[data-action=studio-align-lights]')?.click()
  const overlay = preview.querySelector<HTMLCanvasElement>('.studio-vehicle-preview__overlay')
  if (!overlay) throw new Error('Missing alignment overlay')
  overlay.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
  expect(onLightsChange).toHaveBeenCalledTimes(1)
  const changed = onLightsChange.mock.lastCall?.[0]
  expect(changed.headlights[0].x).toBeCloseTo(22.6)
  expect(changed.headlights[1].x).toBeCloseTo(22.6)
  overlay.getBoundingClientRect = () => ({ left: 0, top: 0, width: 640, height: 360, right: 640, bottom: 360, x: 0, y: 0, toJSON: () => ({}) })
  overlay.setPointerCapture = vi.fn()
  const marker = context.arc.mock.lastCall
  // Select a marker at its rendered location, then move it.
  const calls = context.arc.mock.calls
  const head = calls[calls.length - 4]
  expect(marker).toBeDefined(); if (!head) throw new Error('Missing marker')
  overlay.dispatchEvent(new MouseEvent('pointerdown', { clientX: head[0], clientY: head[1] }))
  overlay.dispatchEvent(new MouseEvent('pointermove', { clientX: head[0] - 10, clientY: head[1] }))
  expect(onLightsChange).toHaveBeenCalledTimes(2)
  const slider = preview.querySelector<HTMLInputElement>('input[type=range]')
  if (!slider) throw new Error('Missing rotation control')
  slider.value = '35'; slider.dispatchEvent(new Event('input'))
  preview.querySelector<HTMLButtonElement>('[data-action=studio-brake]')?.click()
  preview.update({ ...content, label: 'Updated', lights: onLightsChange.mock.lastCall?.[0] })
  expect(slider.value).toBe('35')
  expect(preview.querySelector('[data-action=studio-brake]')?.getAttribute('aria-pressed')).toBe('true')
  expect(preview.querySelector('[role=img]')?.getAttribute('aria-label')).toBe('Updated vehicle preview')
  preview.dispose()
})

it('ignores an obsolete track failure after returning to Garage', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ clearRect: vi.fn(), fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn() } as unknown as CanvasRenderingContext2D)
  const content = bundledStudioSkins()[0]; if (!content) throw new Error('Missing bundled artwork')
  let rejectTrack: (error: Error) => void = () => { throw new Error('Track was not started') }
  createTrack.mockImplementationOnce(() => new Promise((_, reject) => { rejectTrack = reject }))
  const preview = createStudioVehiclePreview(content); document.body.append(preview)
  await vi.waitFor(() => expect(draw).toHaveBeenCalled())
  preview.querySelector<HTMLButtonElement>('[data-action=studio-track-day]')?.click()
  await vi.waitFor(() => expect(createTrack).toHaveBeenCalled())
  preview.querySelector<HTMLButtonElement>('[data-action=studio-garage]')?.click()
  rejectTrack(new Error('Obsolete failure'))
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(preview.querySelector('.studio-vehicle-preview__status')?.textContent).toBe('')
  preview.dispose(); preview.dispose()
})

it('destroys a ready track preview only once on repeated disposal', async () => {
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ clearRect: vi.fn(), fillRect: vi.fn(), save: vi.fn(), restore: vi.fn(), translate: vi.fn(), rotate: vi.fn(), scale: vi.fn() } as unknown as CanvasRenderingContext2D)
  const content = bundledStudioSkins()[0]; if (!content) throw new Error('Missing bundled artwork')
  const stop = vi.fn(); createTrack.mockResolvedValueOnce(stop)
  const preview = createStudioVehiclePreview(content); document.body.append(preview)
  await vi.waitFor(() => expect(draw).toHaveBeenCalled())
  preview.querySelector<HTMLButtonElement>('[data-action=studio-track-day]')?.click()
  await vi.waitFor(() => expect(createTrack).toHaveBeenCalled())
  await vi.waitFor(() => expect(preview.querySelector('.studio-vehicle-preview__status')?.textContent).toBe(''))
  preview.dispose(); preview.dispose(); expect(stop).toHaveBeenCalledTimes(1)
})

it('uses the nearest marker and a larger touch target in CSS pixels', () => {
  const markers = [{ x: 100, y: 100 }, { x: 125, y: 100 }]
  expect(nearestLightMarker(markers, { x: 120, y: 100 }, { width: 320, height: 180 }, true)).toBe(markers[1])
  expect(nearestLightMarker(markers, { x: 60, y: 100 }, { width: 320, height: 180 }, true)).toBe(markers[0])
  expect(nearestLightMarker(markers, { x: 60, y: 100 }, { width: 320, height: 180 }, false)).toBeUndefined()
})
