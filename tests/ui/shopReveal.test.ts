// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { FeedbackEvent } from '@/application/ports/feedback'
import type { ShopReceipt } from '@/domain/progression/shopCommand'
import { WebAudioAdapter, type ToneSink } from '@/infrastructure/feedback/webAudioAdapter'
import { withShopEffectPreview } from '@/presentation/shopEffectPreview'
import { showShopReveal } from '@/ui/components/shopReveal'
import { createModalFrame } from '@/ui/modals/modalFrame'

vi.mock('@/presentation/shopEffectPreview', () => ({
  withShopEffectPreview: vi.fn((vehicle: HTMLCanvasElement) => vehicle),
}))
vi.mock('@/presentation/vehicleBitmapArt', () => ({
  getVehicleBodyBitmap: () => document.createElement('img'),
  vehicleBitmapUrl: () => '/vehicle.webp',
}))
vi.mock('@/presentation/vehiclePaintArt', () => ({
  canApplyVehicleFinish: () => true,
  createShopVehicleBitmap: () => document.createElement('canvas'),
}))

let sequence = 0
function purchase(): ShopReceipt {
  const operationId = `00000000-0000-4000-8000-${String(++sequence).padStart(12, '0')}`
  return {
    operationId,
    command: { kind: 'purchase', operationId, expectedRevision: 0, key: { car: 'blue', item: 'neon' },
      price: 100, lines: [], offerRevision: 1, rate: 5 },
    timestamp: 10, credited: 0, spent: 100, balance: 5,
  }
}

function checkout() {
  const { overlay, body, footer } = createModalFrame('Shop', '', vi.fn())
  const trigger = document.createElement('button')
  const hidden = document.createElement('span')
  hidden.hidden = true
  footer.inert = true
  body.append(trigger, hidden)
  document.body.append(overlay)
  trigger.focus()
  const options = {
    receipt: purchase(),
    appearance: { car: 'blue', paint: 'factory', finish: 'matte', neon: 'gold' },
    feedback: { unlock: vi.fn(), setEnabled: vi.fn(), handle: vi.fn<(event: FeedbackEvent) => void>(), silenceContinuous: vi.fn(), destroy: vi.fn() },
    quality: 'medium',
    playVictoryFireworks: vi.fn(() => vi.fn()),
    onEquip: vi.fn(async () => undefined),
    onDone: vi.fn(),
  } as const
  function control(action: 'skip' | 'equip' | 'done'): HTMLButtonElement {
    const button = overlay.querySelector<HTMLButtonElement>(`[data-action="shop-reveal-${action}"]`)
    if (!button) throw new Error(`Missing reveal action ${action}`)
    return button
  }
  return { overlay, body, footer, trigger, hidden, options, control }
}

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
  document.body.replaceChildren()
})

it('skips motion and audio, retains the purchase, and restores Shop state on Done', () => {
  const { overlay, body, footer, trigger, hidden, options, control } = checkout()
  const stop = vi.fn()
  options.playVictoryFireworks.mockReturnValueOnce(stop)
  const cleanup = showShopReveal(overlay, options)
  expect(body.hidden).toBe(true)
  expect(body.inert).toBe(true)
  expect(document.activeElement).toBe(control('skip'))
  expect(options.playVictoryFireworks).toHaveBeenCalledWith(expect.any(HTMLElement), 'medium')
  expect(overlay.querySelector('.shop-reveal-car')?.getAttribute('style')).toContain('--shop-reveal-neon')
  const cue = options.feedback.handle.mock.calls[0]?.[0]
  if (cue?.type !== 'ui') throw new Error('Missing reveal cue')
  expect(cue.sound).toBe('shop-unlock')
  expect(cue.signal?.aborted).toBe(false)

  control('skip').click()
  expect(stop).toHaveBeenCalledOnce()
  expect(cue.signal?.aborted).toBe(true)
  expect(control('equip').hidden).toBe(false)
  expect(document.activeElement).toBe(control('equip'))
  control('done').click()
  expect(options.onEquip).not.toHaveBeenCalled()
  expect(options.onDone).toHaveBeenCalledOnce()
  expect(body.hidden).toBe(false)
  expect(body.inert).toBeFalsy()
  expect(footer.inert).toBe(true)
  expect(hidden.hidden).toBe(true)
  expect(overlay.querySelector('.modal-card')?.getAttribute('aria-label')).toBe('Shop')
  expect(document.activeElement).toBe(trigger)
  cleanup()
  expect(options.onDone).toHaveBeenCalledOnce()
})

it('renders the static owned result for reduced motion and low quality', () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  const reduced = checkout()
  const disposeReduced = showShopReveal(reduced.overlay, reduced.options)
  expect(reduced.control('skip').hidden).toBe(true)
  expect(reduced.control('equip').hidden).toBe(false)
  expect(reduced.options.feedback.handle).not.toHaveBeenCalled()
  expect(reduced.options.playVictoryFireworks).not.toHaveBeenCalled()
  disposeReduced()

  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
  const low = checkout()
  const disposeLow = showShopReveal(low.overlay, { ...low.options, quality: 'low' })
  expect(low.control('skip').hidden).toBe(true)
  expect(low.options.playVictoryFireworks).not.toHaveBeenCalled()
  disposeLow()
})

it('reveals actions after the timer and avoids another cinematic for the same receipt', () => {
  vi.useFakeTimers()
  const { overlay, options, control } = checkout()
  const cleanup = showShopReveal(overlay, options)
  expect(showShopReveal(overlay, options)).toBe(cleanup)
  vi.advanceTimersByTime(1_900)
  expect(control('equip').hidden).toBe(false)
  cleanup()
  const recovered = checkout()
  const disposeRecovery = showShopReveal(recovered.overlay, options)
  expect(options.feedback.handle).toHaveBeenCalledOnce()
  expect(options.playVictoryFireworks).toHaveBeenCalledOnce()
  expect(recovered.control('skip').hidden).toBe(true)
  disposeRecovery()
})

it('keeps the owned result and allows retry when equip fails', async () => {
  const { overlay, options, control } = checkout()
  options.onEquip.mockRejectedValueOnce(new Error('Reconnect to equip.'))
  showShopReveal(overlay, { ...options, quality: 'low' })
  control('equip').click()
  control('equip').click()
  expect(options.onEquip).toHaveBeenCalledOnce()
  await vi.waitFor(() => expect(overlay.querySelector('[role="alert"]')?.textContent).toBe('Reconnect to equip.'))
  expect(options.onDone).not.toHaveBeenCalled()
  control('equip').click()
  await vi.waitFor(() => expect(options.onDone).toHaveBeenCalledOnce())
  expect(overlay.querySelector('.shop-reveal')).toBeNull()
})

it('only mounts a confirmed receipt for the purchased car and item', () => {
  const { overlay, options } = checkout()
  const badReceipt = { ...options.receipt, spent: 1 }
  showShopReveal(overlay, { ...options, receipt: badReceipt })
  showShopReveal(overlay, { ...options, appearance: { ...options.appearance, car: 'red' } })
  showShopReveal(overlay, { ...options, appearance: { ...options.appearance, neon: undefined } })
  expect(overlay.querySelector('.shop-reveal')).toBeNull()
  expect(options.feedback.handle).not.toHaveBeenCalled()
})

it('reveals a confirmed Light trails purchase at its own price and can equip it immediately', async () => {
  const { overlay, options, control } = checkout()
  const receipt: ShopReceipt = {
    ...options.receipt, spent: 200,
    command: {
      kind: 'purchase', operationId: options.receipt.operationId, expectedRevision: 0,
      key: { car: 'blue', item: 'lightTrails' }, price: 200, lines: [], offerRevision: 1, rate: 5,
    },
  }
  showShopReveal(overlay, {
    ...options, receipt, quality: 'low',
    appearance: { car: 'blue', paint: 'factory', finish: 'matte', lightTrails: 'gold' },
  })
  expect(overlay.querySelector('.shop-reveal h2')?.textContent).toBe('Light trails unlocked')
  expect(overlay.querySelector('.shop-reveal-car canvas')).not.toBeNull()
  expect(withShopEffectPreview).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement),
    expect.objectContaining({ lightTrails: 'gold' }))
  expect(overlay.querySelector('.shop-reveal-details')?.textContent).toBe('Sport coupe · 200 coins spent · 5 left')
  control('equip').click()
  await vi.waitFor(() => expect(options.onDone).toHaveBeenCalledOnce())
  expect(options.onEquip).toHaveBeenCalledOnce()
})

it('leaves the shared audio adapter muted while playing the cinematic', () => {
  const { overlay, options } = checkout()
  const playMenu = vi.fn(() => true)
  const sink: ToneSink = {
    unlock: vi.fn(), playMenu, play: vi.fn(), playLanding: vi.fn(),
    setEngine: vi.fn(), setSurface: vi.fn(), setSlip: vi.fn(), silenceContinuous: vi.fn(), destroy: vi.fn(),
  }
  const feedback = new WebAudioAdapter(() => sink, false)
  feedback.unlock()
  const cleanup = showShopReveal(overlay, { ...options, feedback })
  expect(playMenu).not.toHaveBeenCalled()
  expect(options.playVictoryFireworks).toHaveBeenCalledOnce()
  cleanup()
})
