// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { newQuestLedger } from '@/domain/progression/quests'
import { DEFAULT_PLAYER_BUILDS } from '@/domain/race/playerStatAllocation'
import * as effectPreview from '@/presentation/shopEffectPreview'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { requireFixture } from '../fixtures/requireFixture'

type GarageActions = Parameters<typeof createGarageModal>[2]
type GarageOptions = NonNullable<Parameters<typeof createGarageModal>[3]>

const goldPaint: NonNullable<GarageOptions['initialPaint']> = {
  ledger: { ...newQuestLedger(0), paintGarage: { red: { owned: ['orange', 'gold'], equipped: 'gold' } } },
  error: null,
}

function mountGarage(use: Partial<GarageActions> = {}, options: GarageOptions = {}) {
  const actions = {
    close: vi.fn(),
    save: vi.fn(() => true),
    paint: vi.fn(),
    outfit: vi.fn(),
    shopTestDrive: vi.fn(),
    ...use,
  }
  const modal = createGarageModal(undefined, 'blue', actions, options)
  document.body.append(modal)
  const find = (action: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
  const button = (action: string) => requireFixture(find(action))
  const open = () => { button('garage-paint-tab').click(); button('garage-open-shop').click() }
  return { actions, modal, find, button, open }
}

beforeEach(() => {
  vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(document.createElement('img'))
  vi.spyOn(paintArt, 'createShopVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
  vi.spyOn(effectPreview, 'withShopEffectPreview').mockImplementation(vehicle => vehicle)
})

afterEach(() => {
  document.body.replaceChildren()
  vi.restoreAllMocks()
})

describe('Garage shop try-on', () => {
  it('replaces Metallic with a single earned Neon effect from any car without equipping it', () => {
    const { actions, button, modal, open } = mountGarage({}, { initialPaint: goldPaint })
    open()
    expect(button('shop-preview-metallic').getAttribute('aria-pressed')).toBe('true')
    expect(paintArt.createShopVehicleBitmap).toHaveBeenLastCalledWith(expect.any(HTMLImageElement),
      expect.objectContaining({ car: 'blue', paint: 'factory', finish: 'metallic' }))

    button('shop-preview-neon').click()
    expect(button('shop-preview-metallic').getAttribute('aria-pressed')).toBe('false')
    expect(button('shop-preview-neon').getAttribute('aria-pressed')).toBe('true')
    button('shop-color-orange').click()
    expect(button('shop-color-orange').getAttribute('aria-pressed')).toBe('true')
    button('shop-color-gold').click()
    expect(button('shop-color-orange').getAttribute('aria-pressed')).toBe('false')
    expect(button('shop-color-gold').getAttribute('aria-pressed')).toBe('true')
    button('shop-test-drive').click()
    expect(actions.shopTestDrive).toHaveBeenCalledWith(
      expect.objectContaining({ car: 'blue', paint: 'factory', finish: 'matte', neon: 'gold' }),
      DEFAULT_PLAYER_BUILDS,
      expect.any(AbortSignal),
    )
    const controls = [...modal.querySelectorAll<HTMLElement>('.garage-shop-preview [data-action]')]
    expect(controls.map(control => control.dataset.action).sort()).toEqual([
      'shop-color-gold', 'shop-color-orange', 'shop-preview-back', 'shop-preview-chrome', 'shop-preview-lightTrails', 'shop-preview-metallic',
      'shop-preview-neon', 'shop-preview-pearlescent', 'shop-preview-smoke', 'shop-preview-streaks', 'shop-test-drive',
    ])
    expect(actions.paint).not.toHaveBeenCalled()
    expect(actions.outfit).not.toHaveBeenCalled()
    expect(actions.save).not.toHaveBeenCalled()
  })

  it('refreshes Light trails artwork for every selected swatch and restores its trial', async () => {
    const { actions, button, modal } = mountGarage({}, {
      initialPaint: goldPaint, restoreShop: { car: 'blue', paint: 'factory', finish: 'matte', lightTrails: 'gold' },
    })
    await Promise.resolve()
    expect(modal.dataset.garageView).toBe('shop')
    expect(button('shop-preview-lightTrails').getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button('shop-preview-lightTrails'))
    expect(paintArt.createShopVehicleBitmap).toHaveBeenLastCalledWith(expect.any(HTMLImageElement),
      expect.objectContaining({ lightTrails: 'gold' }))
    button('shop-color-orange').click()
    expect(paintArt.createShopVehicleBitmap).toHaveBeenLastCalledWith(expect.any(HTMLImageElement),
      expect.objectContaining({ lightTrails: 'orange' }))
    expect(effectPreview.withShopEffectPreview).toHaveBeenLastCalledWith(expect.any(HTMLCanvasElement),
      expect.objectContaining({ lightTrails: 'orange' }))
    button('shop-test-drive').click()
    expect(actions.shopTestDrive).toHaveBeenCalledWith(
      { car: 'blue', paint: 'factory', finish: 'matte', lightTrails: 'orange' },
      DEFAULT_PLAYER_BUILDS, expect.any(AbortSignal),
    )
    expect(actions.save).not.toHaveBeenCalled()
  })

  it('guides a guest without unlocked colors and explains an unavailable test drive', () => {
    const { button, find, modal, open } = mountGarage({ shopTrialUnavailable: 'Finish your session to test drive.' })
    open()
    expect(button('shop-test-drive').disabled).toBe(true)
    expect(modal.textContent).toContain('Finish your session to test drive.')
    button('shop-preview-neon').click()
    expect(modal.textContent).toContain('Unlock a paint color to preview Neon.')
    expect(find('shop-color-gold')).toBeNull()
    expect(button('shop-test-drive').disabled).toBe(true)
  })

  it('cancels to Appearance, restores focus, and keeps unsaved tuning intact', () => {
    const drive = vi.fn<NonNullable<GarageActions['shopTestDrive']>>()
    const { actions, button, modal, open } = mountGarage({ shopTestDrive: drive })
    button('garage-minus-braking').click()
    open()
    button('shop-test-drive').click()
    button('close-dialog').click()
    expect(drive.mock.calls[0]?.[2].aborted).toBe(true)
    expect(modal.dataset.garageView).toBe('paint')
    expect(document.activeElement).toBe(button('garage-open-shop'))
    expect(actions.close).not.toHaveBeenCalled()
    button('garage-performance-tab').click()
    expect(modal.querySelector('.garage-budget-count')?.textContent).toBe('1')
    expect(button('garage-save').disabled).toBe(false)
  })

  it('restores the active item and dirty draft after returning from the test track', async () => {
    const { button, modal } = mountGarage({}, {
      initialPaint: goldPaint,
      initialDraft: { ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, braking: 4 } },
      restoreShop: { car: 'blue', paint: 'factory', finish: 'matte', neon: 'gold' },
    })
    await Promise.resolve()
    expect(modal.dataset.garageView).toBe('shop')
    expect(button('shop-preview-neon').getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(button('shop-preview-neon'))
    button('shop-preview-back').click()
    button('garage-performance-tab').click()
    expect(button('garage-save').disabled).toBe(false)
    expect(modal.querySelector('.garage-budget-count')?.textContent).toBe('1')
  })

  it('shows a failed load and allows another attempt', async () => {
    const drive = vi.fn<NonNullable<GarageActions['shopTestDrive']>>().mockRejectedValueOnce(new Error('Track failed to load'))
    const { button, modal, open } = mountGarage({ shopTestDrive: drive })
    open()
    button('shop-test-drive').click()
    expect(button('shop-test-drive').disabled).toBe(true)
    await vi.waitFor(() => expect(modal.querySelector('[role="alert"]:not([hidden])')?.textContent).toContain('Test drive unavailable. Try again.'))
    button('shop-test-drive').click()
    expect(drive).toHaveBeenCalledTimes(2)
  })

  it('aborts pending work on account replacement and discards the old palette and preview', async () => {
    let cleanup: (() => void) | undefined
    let reject: ((error: Error) => void) | undefined
    const drive = vi.fn<NonNullable<GarageActions['shopTestDrive']>>(() => new Promise((_, fail) => { reject = fail }))
    const previous = mountGarage({ shopTestDrive: drive, registerCleanup: dispose => { cleanup = dispose } }, { initialPaint: goldPaint })
    previous.open()
    previous.button('shop-preview-neon').click()
    previous.button('shop-test-drive').click()
    requireFixture(cleanup)()
    previous.modal.remove()
    const current = mountGarage()
    current.open()
    current.button('shop-preview-neon').click()
    requireFixture(reject)(new Error('Outdated request'))
    await Promise.resolve()
    expect(drive.mock.calls[0]?.[2].aborted).toBe(true)
    expect(current.find('shop-color-gold')).toBeNull()
    expect(current.modal.textContent).toContain('Unlock a paint color to preview Neon.')
    expect(current.modal.textContent).not.toContain('Test drive unavailable. Try again.')
  })

  it('removes a stale swatch after the active account inventory refreshes', () => {
    const { button, find, modal, open } = mountGarage({}, { initialPaint: goldPaint })
    open()
    button('shop-preview-neon').click()
    refreshGarageModal(modal, { ledger: newQuestLedger(0), error: null }, null)
    expect(find('shop-color-gold')).toBeNull()
    expect(button('shop-test-drive').disabled).toBe(true)
  })
})

it('passes the chosen car and unsaved builds into the shared storefront', () => {
  const openStore = vi.fn()
  const { open, button } = mountGarage({ openStore }, { initialPaint: goldPaint })
  open()
  expect(openStore).toHaveBeenCalledWith('blue', DEFAULT_PLAYER_BUILDS, false)
  button('garage-collection-tab').click()
  button('garage-sell-sr').click()
  expect(openStore).toHaveBeenCalledWith('blue', DEFAULT_PLAYER_BUILDS, true)
})

it('restores the equipped finish, Neon and Light trails after previewing a different earned color', () => {
  const shop = { coins: 0, owned: [{ car: 'blue', item: 'metallic' }, { car: 'blue', item: 'neon' }, { car: 'blue', item: 'lightTrails' }],
    equipped: { blue: { finish: 'metallic', neon: 'gold', lightTrails: 'orange' } } } as const
  vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
  const { actions, modal, button, open } = mountGarage({}, { initialPaint: { ...goldPaint, shop } })
  open()
  button('shop-preview-neon').click()
  button('shop-color-orange').click()
  button('shop-preview-lightTrails').click()
  button('shop-color-gold').click()
  button('shop-preview-back').click()
  expect(modal.querySelector('.garage-appearance-finish')?.textContent).toBe('Metallic')
  expect(modal.querySelector('.garage-appearance-neon')?.textContent).toBe('Gold')
  expect(modal.querySelector('.garage-appearance-lightTrails')?.textContent).toBe('Orange')
  expect(actions.save).not.toHaveBeenCalled()
})
