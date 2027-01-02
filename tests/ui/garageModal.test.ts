import { requireFixture } from '../fixtures/requireFixture'
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { createGarageModal, refreshGarageModal } from '@/ui/modals/garageModal'
import { SLEIGH_SKIN_ID, studioSkinId } from '@/domain/progression/vehicleSkinId'
import { createPaintInventory, PAINT_COLORS } from '@/domain/progression/carPaint'
import { DEFAULT_SHOP_CONFIG } from '@/domain/progression/shopOffers'
import { newQuestLedger } from '@/domain/progression/quests'
import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { awardOutfit } from '@/domain/progression/racerCards'
import { createRacerReveal } from '@/ui/components/racerReveal'
import { DEFAULT_PLAYER_BUILDS, type PlayerAttribute } from '@/domain/race/playerStatAllocation'
import * as bitmapArt from '@/presentation/vehicleBitmapArt'
import * as paintArt from '@/presentation/vehiclePaintArt'

describe('garage modal', () => {
  it('opens the fixed stock Cup car in Appearance and closes without tuning', () => {
    const close = vi.fn()
    const save = vi.fn()
    const modal = createGarageModal(undefined, 'yellow', { close, save }, { rematch: 'stock-cup' })
    expect(modal.dataset.garageView).toBe('paint')
    expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('stock performance')
    expect(modal.querySelector('[data-action="garage-car-red"]')).toBeNull()
    expect(modal.querySelector<HTMLElement>('[data-action="garage-previous"]')?.hidden).toBe(true)
    expect(modal.querySelector<HTMLElement>('[data-action="garage-next"]')?.hidden).toBe(true)
    expect(modal.querySelector('[data-action="garage-minus-braking"]')).toBeNull()
    expect(modal.querySelector<HTMLElement>('[data-action="garage-save"]')?.hidden).toBe(true)
    requireFixture(modal.querySelector<HTMLButtonElement>('.modal-back')).click()
    expect(close).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
  })

  it('defaults a tuned Cup to its featured build, with appearance accessible and no race launch', () => {
    const save = vi.fn()
    const close = vi.fn()
    const modal = createGarageModal(undefined, 'yellow', { close, save }, { rematch: 'weekly-cup-tuned' })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    expect(modal.dataset.garageView).toBe('performance')
    expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('Tuning locks')
    expect(modal.querySelector<HTMLElement>('.garage-mode-tabs')?.hidden).toBe(false)
    expect(modal.querySelector('[data-action="garage-car-red"]')).toBeNull()
    expect(control('garage-previous').hidden).toBe(true)
    expect(control('garage-next').hidden).toBe(true)
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    control('garage-paint-tab').click()
    expect(modal.dataset.garageView).toBe('paint')
    control('garage-performance-tab').click()
    expect(control('garage-save').disabled).toBe(false)
    control('garage-save').click()
    expect(save).toHaveBeenCalledExactlyOnceWith({ ...DEFAULT_PLAYER_BUILDS,
      yellow: { ...DEFAULT_PLAYER_BUILDS.yellow, braking: 4, speed: 6 } }, 'yellow')
    expect(modal.querySelector<HTMLElement>('[data-action="garage-race-again"]')?.hidden).toBe(true)
    requireFixture(modal.querySelector<HTMLButtonElement>('.modal-back')).click()
    expect(close).toHaveBeenCalledOnce()
  })

  it('keeps Cup launch out of an optional tuning visit', () => {
    const modal = createGarageModal(undefined, 'yellow', { close: vi.fn(), save: vi.fn() }, { rematch: 'weekly-cup' })
    expect(modal.dataset.garageView).toBe('performance')
    expect(modal.querySelector<HTMLElement>('[data-action="start-weekly-cup"]')?.hidden).toBe(true)
  })

  it('returns from Appearance to the requested Drift controls', () => {
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn() }, {
      restoreTab: 'paint', drift: { initial: 'drift' }, initialPaint: { ledger: newQuestLedger(0), error: null },
    })
    expect(modal.dataset.garageView).toBe('paint')
    requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-performance-tab"]')).click()
    expect(modal.dataset.garageView).toBe('performance')
    expect(modal.querySelector('[data-action="garage-tune-drift"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.querySelector('[data-action="garage-minus-steering"]')).not.toBeNull()
    expect(modal.textContent).not.toContain('stock performance')
  })

  it.each([
    ['yellow', 'vintageSkin', 'red', 'blue', 'white', 'yellow:vintage', 'Vintage 1920'],
    ['green', 'monsterTruckSkin', 'green', 'yellow', 'lime', 'green:monster-truck', 'Monster Truck 1980'],
  ] as const)('paints the %s seasonal body with owned Metallic and independent Neon', (car, field, rare, superRare, common, skin, name) => {
    const bitmap = {} as HTMLImageElement
    const resolve = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    const paint = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
    const ledger = { ...newQuestLedger(0), paintGarage: {
      [car]: { owned: [rare, superRare, common], equipped: rare },
      red: { owned: ['gold' as const], equipped: 'gold' as const },
    } }
    const shop = { coins: 0, owned: [{ car, item: 'metallic' }, { car, item: 'neon' }],
      equipped: { [car]: { finish: 'metallic', neon: 'gold' } } } as const
    const snapshot = { ledger, shop, error: null, [field]: 'equipped' as const }
    try {
      const modal = createGarageModal(undefined, car, { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, { initialPaint: snapshot })
      const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
      control('garage-paint-tab').click()
      expect(resolve).toHaveBeenCalledWith(car, skin)
      expect(paint).toHaveBeenCalledWith(bitmap, { car, paint: rare, skin, finish: 'metallic' })
      expect(modal.querySelector('.garage-art-slot [role="img"]')?.getAttribute('aria-label')).toBe(`${name} in ${PAINT_COLORS[rare].label}`)
      expect(modal.querySelector('.garage-appearance-finish')?.textContent).toBe('Metallic')
      expect(modal.querySelector('.garage-appearance-neon')?.textContent).toBe('Gold')
      refreshGarageModal(modal, { ...snapshot, ledger: { ...ledger, paintGarage: { ...ledger.paintGarage, [car]: { owned: [rare, superRare, common], equipped: common } } } }, null)
      expect(paint).toHaveBeenLastCalledWith(bitmap, { car, paint: common, skin, finish: 'metallic' })
      expect(requireFixture(modal.querySelector<HTMLElement>('.garage-art-slot')).style.getPropertyValue('--underglow')).toBe(PAINT_COLORS.gold.swatch)

    } finally {
      resolve.mockRestore()
      paint.mockRestore()
    }
  })
  it('keeps Tune focused on the selected build, with vehicle artwork only in Appearance', () => {
    const snapshot = { ledger: newQuestLedger(0), error: null }
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, { notice: null, initialPaint: snapshot, showCards: true })
    modal.querySelector<HTMLButtonElement>('[data-action="garage-performance-tab"]')?.click()
    const control = (action: string) => {
      const found = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!found) throw new Error(`Missing control: ${action}`)
      return found
    }
    const hero = modal.querySelector<HTMLElement>('.garage-hero')
    const art = modal.querySelector('.garage-art-slot')
    const points = modal.querySelector('.garage-budget-count')
    expect(modal.querySelector('.modal-header .garage-mode-tabs')).not.toBeNull()
    expect(control('garage-performance-tab').textContent).toBe('Tune')
    expect(hero?.hidden).toBe(true)
    expect(art?.childElementCount).toBe(0)
    expect(modal.querySelector('.garage-tune-context')?.textContent).toBe('Balanced')
    expect(points?.textContent).toBe('0')
    expect(control('garage-car-blue').querySelector('.garage-car-state')?.textContent).toBe('')
    control('garage-minus-braking').click()
    expect(points?.textContent).toBe('1')
    expect(control('garage-save').disabled).toBe(false)
    control('garage-paint-tab').click()
    expect(hero?.hidden).toBe(false)
    expect(art?.querySelector('img')).not.toBeNull()
    control('garage-outfit-tab').click()
    expect(hero?.hidden).toBe(true)
    expect(art?.childElementCount).toBe(0)
    control('garage-performance-tab').click()
    expect(points?.textContent).toBe('1')
    expect(art?.childElementCount).toBe(0)
    control('garage-plus-speed').click()
    expect(points?.textContent).toBe('0')
    expect(control('garage-save').disabled).toBe(false)
  })

  it('races again from the post-race Garage and saves dirty tuning before launch', () => {
    const save = vi.fn()
    const close = vi.fn()
    const raceAgain = vi.fn()
    const modal = createGarageModal(undefined, 'red', { close, save, raceAgain }, { notice: null, initialPaint: undefined, showCards: false, rematch: true })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const launch = control('garage-race-again')
    expect(control('garage-performance-tab').getAttribute('aria-pressed')).toBe('true')
    expect(modal.querySelector('[data-action="garage-car-blue"]')).toBeNull()
    expect(modal.querySelector<HTMLElement>('.garage-mode-tabs')?.hidden).toBe(true)
    expect(modal.querySelector('[data-action="garage-save"]:not([hidden])')).toBeNull()
    expect(launch.textContent).toBe('Race again')
    expect(launch.dataset.menuActionIntent).toBe('primary')
    expect(modal.querySelector('.garage-rematch-art img')?.getAttribute('src')).toBe(bitmapArt.vehicleSkinUrl('red'))
    expect(modal.querySelector('.modal-subtitle')?.textContent).toBe('Muscle car · Pavement specialist')
    expect(modal.querySelectorAll('.garage-stat-stepper[data-ui-surface="glass"]')).toHaveLength(5)
    const details = requireFixture(modal.querySelector<HTMLDetailsElement>('.garage-tune-details'))
    expect(details.open).toBe(false)
    expect(details.textContent).toContain('u = simulation unit')
    expect(details.textContent).toContain('removed factory points')
    expect(launch.disabled).toBe(false)
    launch.click()
    expect(raceAgain).toHaveBeenCalledOnce()
    expect(save).not.toHaveBeenCalled()
    raceAgain.mockClear()
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    expect(modal.querySelector('[data-action="garage-save"]:not([hidden])')).toBeNull()
    expect(launch.dataset.menuActionIntent).toBe('primary')
    expect(launch.textContent).toBe('Save & race')
    expect(launch.disabled).toBe(false)
    launch.click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 6, braking: 4 } }, 'red')
    expect(close).not.toHaveBeenCalled()
    expect(raceAgain).toHaveBeenCalledOnce()
    expect(save).toHaveBeenCalledBefore(raceAgain)
  })

  it('retains post-race tuning and stays in the Garage when saving fails', () => {
    const save = vi.fn<() => boolean>().mockReturnValueOnce(false).mockReturnValue(true)
    const raceAgain = vi.fn()
    const close = vi.fn()
    const modal = createGarageModal(undefined, 'red', { close, save, raceAgain }, { rematch: true })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const launch = control('garage-race-again')
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    const changedPoints = () => Array.from(modal.querySelectorAll('.garage-stat-delta:not([hidden])'), delta => delta.textContent)
    launch.click()
    expect(raceAgain).not.toHaveBeenCalled()
    expect(close).not.toHaveBeenCalled()
    expect(launch.textContent).toBe('Save & race')
    expect(launch.disabled).toBe(false)
    expect(changedPoints()).toEqual(['+1', '−1'])
    launch.click()
    expect(save).toHaveBeenNthCalledWith(2, { ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 6, braking: 4 } }, 'red')
    expect(raceAgain).toHaveBeenCalledOnce()
    expect(changedPoints()).toEqual([])
  })

  it('limits meter adjustments to the points released by other stats', () => {
    const save = vi.fn()
    const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save, raceAgain: vi.fn() }, { rematch: true })
    const setMeter = (name: string, points: number) => {
      const meter = requireFixture(modal.querySelector<HTMLInputElement>(`input[aria-label="${name}"]`))
      meter.valueAsNumber = points
      meter.dispatchEvent(new Event('input'))
      return meter.valueAsNumber
    }
    expect(setMeter('Top speed', 10)).toBe(5)
    expect(setMeter('Braking', 2)).toBe(2)
    expect(setMeter('Top speed', 10)).toBe(8)
    requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-race-again"]')).click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 8, braking: 2 } }, 'red')
  })

  it('confirms a post-race factory reset and applies it to the draft only', () => {
    const save = vi.fn()
    const raceAgain = vi.fn()
    const builds = { ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 6, braking: 4 } }
    const modal = createGarageModal(builds, 'red', { close: vi.fn(), save, raceAgain }, { rematch: true })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const launch = control('garage-race-again')
    const reset = control('garage-reset')
    const budget = requireFixture(modal.querySelector('.garage-budget-count'))
    control('garage-minus-braking').click()
    expect(budget.textContent).toBe('1')
    reset.click()
    expect(budget.textContent).toBe('1')
    control('garage-keep-editing').click()
    expect(budget.textContent).toBe('1')
    expect(launch.textContent).toBe('Save & race')
    reset.click()
    control('garage-confirm-reset').click()
    expect(budget.textContent).toBe('0')
    expect(launch.textContent).toBe('Save & race')
    expect(save).not.toHaveBeenCalled()
    expect(raceAgain).not.toHaveBeenCalled()
    launch.click()
    expect(save).toHaveBeenCalledWith(DEFAULT_PLAYER_BUILDS, 'red')
    expect(raceAgain).toHaveBeenCalledOnce()
  })

  it('saves and retries a paused race in one action, but never retries after a failed save', () => {
    const save = vi.fn<() => boolean>().mockReturnValueOnce(false).mockReturnValue(true)
    const raceAgain = vi.fn()
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save, raceAgain }, { notice: null, initialPaint: undefined, showCards: false, rematch: 'pause' })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const retry = control('garage-race-again')
    expect(retry.textContent).toBe('Retry')
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    expect(retry.textContent).toBe('Save & retry')
    expect(retry.disabled).toBe(false)
    retry.click()
    expect(raceAgain).not.toHaveBeenCalled()
    expect(retry.textContent).toBe('Save & retry')
    retry.click()
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 6, braking: 4 } }, 'blue')
    expect(raceAgain).toHaveBeenCalledOnce()
    expect(retry.textContent).toBe('Retry')
  })

  it('renders the raced car’s equipped finish once and keeps that preview while tuning', () => {
    const bitmap = document.createElement('img')
    const painted = document.createElement('canvas')
    const loadBody = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    const renderPaint = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue(painted)
    const ledger = { ...newQuestLedger(0), paintGarage: { red: { owned: ['magenta'], equipped: 'magenta' } } } as const
    const shop = { coins: 25, owned: [{ car: 'red', item: 'metallic' }], equipped: { red: { finish: 'metallic' } } } as const
    try {
      const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save: vi.fn() }, {
        rematch: true, initialPaint: { ledger, shop, error: null },
      })
      expect(renderPaint).toHaveBeenCalledWith(bitmap, { car: 'red', paint: 'magenta', skin: undefined, finish: 'metallic' })
      expect(modal.querySelector('.garage-rematch-art canvas')).toBe(painted)
      requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-minus-braking"]')).click()
      expect(modal.querySelector('.garage-rematch-art canvas')).toBe(painted)
      expect(renderPaint).toHaveBeenCalledOnce()
    } finally {
      loadBody.mockRestore()
      renderPaint.mockRestore()
    }
  })

  it('prepares only the featured car and starts the Cup only after a successful save', () => {
    const save = vi.fn<() => boolean>().mockReturnValueOnce(false).mockReturnValue(true)
    const start = vi.fn()
    const modal = createGarageModal(undefined, 'yellow', { close: vi.fn(), save, raceAgain: start },
      { notice: null, initialPaint: undefined, showCards: false, rematch: 'weekly-cup' })
    const control = (id: string) => {
      const found = modal.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)
      if (!found) throw new Error(`Missing control: ${id}`)
      return found
    }
    const launch = control('start-weekly-cup')
    expect(launch.textContent).toBe('Start Weekly Cup')
    expect(modal.querySelector('[data-action="garage-car-red"]')).toBeNull()
    expect(modal.querySelector<HTMLElement>('.garage-mode-tabs')?.hidden).toBe(true)
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    expect(launch.textContent).toBe('Save & start Weekly Cup')
    launch.click()
    expect(start).not.toHaveBeenCalled()
    launch.click()
    expect(save).toHaveBeenLastCalledWith({ ...DEFAULT_PLAYER_BUILDS,
      yellow: { ...DEFAULT_PLAYER_BUILDS.yellow, speed: 6, braking: 4 } }, 'yellow')
    expect(start).toHaveBeenCalledOnce()
  })

  it('shows an unlocked Super Rare body color with Matte and no neon until shop effects are equipped', () => {
    const ledger = { ...newQuestLedger(0), paintGarage: { blue: { owned: ['silver'], equipped: 'silver' } } } as const
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, {
      initialPaint: { ledger, error: null }, restoreTab: 'paint',
    })
    expect(modal.querySelector('.garage-paint-equipped')?.getAttribute('aria-label')).toBe('Current body color: Silver')
    expect(modal.querySelector('.garage-appearance-finish')?.textContent).toBe('Matte')
    expect(modal.querySelector('.garage-appearance-neon')?.textContent).toBe('None')
    expect(requireFixture(modal.querySelector<HTMLElement>('.garage-art-slot')).style.getPropertyValue('--underglow')).toBe('')
    expect(modal.querySelector('[data-action^="garage-neon-"]')).toBeNull()
  })

  it('restores the purchased Neon on its own car when cycling through Garage', () => {
    const ledger = { ...newQuestLedger(0), paintGarage: { red: { owned: ['gold'], equipped: 'gold' } } } as const
    const shop = { coins: 0, owned: [{ car: 'blue', item: 'neon' }], equipped: { blue: { neon: 'gold' } } } as const
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, {
      initialPaint: { ledger, shop, error: null }, restoreTab: 'paint',
    })
    const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const glow = () => requireFixture(modal.querySelector<HTMLElement>('.garage-art-slot')).style.getPropertyValue('--underglow')
    expect(glow()).toBe(PAINT_COLORS.gold.swatch)
    control('garage-next').click()
    expect(glow()).toBe('')
    expect(modal.querySelector('.garage-appearance-neon')?.textContent).toBe('None')
    control('garage-previous').click()
    expect(glow()).toBe(PAINT_COLORS.gold.swatch)
  })


  it('shows only currently listed previews and renders an effect with the equipped finish', async () => {
    const bitmap = document.createElement('img')
    const resolve = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
    const paint = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
    const preview = vi.spyOn(paintArt, 'createShopVehicleBitmap').mockImplementation(() => document.createElement('canvas'))
    const ledger = { ...newQuestLedger(0), paintGarage: { red: { owned: ['gold'], equipped: 'gold' } } } as const
    const shop = { coins: 0, owned: [{ car: 'blue', item: 'chrome' }], equipped: { blue: { finish: 'chrome' } } } as const
    const listings = DEFAULT_SHOP_CONFIG.listings.filter(item => item.car === 'blue' && item.item === 'neon')
    const shopTestDrive = vi.fn()
    const loadShopTrialConfig = () => Promise.resolve({ ...DEFAULT_SHOP_CONFIG, listings })
    const cleanup = vi.fn()
    try {
      const modal = createGarageModal(undefined, 'blue', {
        close: vi.fn(), save: vi.fn(), shopTestDrive, loadShopTrialConfig, registerCleanup: cleanup,
      }, { restoreTab: 'paint', initialPaint: { ledger, shop, error: null } })
      const find = (action: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      requireFixture(find('garage-open-shop')).click()
      expect(find('shop-test-drive')?.disabled).toBe(true)
      await vi.waitFor(() => expect(find('shop-preview-neon')).not.toBeNull())
      expect(find('shop-preview-metallic')).toBeNull()
      expect(preview).toHaveBeenLastCalledWith(bitmap, expect.objectContaining({ finish: 'chrome', neon: 'gold' }))
      requireFixture(find('shop-test-drive')).click()
      expect(shopTestDrive).toHaveBeenCalledWith({ car: 'blue', paint: 'factory', finish: 'matte', neon: 'gold' },
        DEFAULT_PLAYER_BUILDS, expect.any(AbortSignal))
    } finally {
      cleanup.mock.calls[0]?.[0]()
      resolve.mockRestore()
      paint.mockRestore()
      preview.mockRestore()
    }
  })

  it('opens the Shop with the tuning draft and restores the Sell SR entry in My paints', () => {
    const openStore = vi.fn()
    const actions = { close: vi.fn(), save: vi.fn(), paint: vi.fn(), openStore }
    const initialPaint = { ledger: newQuestLedger(0), error: null }
    const garage = createGarageModal(undefined, 'blue', actions, { initialPaint })
    const click = (modal: HTMLElement, action: string) =>
      requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
    click(garage, 'garage-minus-braking')
    click(garage, 'garage-paint-tab')
    click(garage, 'garage-open-shop')
    const draft = { ...DEFAULT_PLAYER_BUILDS, blue: { ...DEFAULT_PLAYER_BUILDS.blue, braking: DEFAULT_PLAYER_BUILDS.blue.braking - 1 } }
    expect(openStore).toHaveBeenLastCalledWith('blue', draft, false)
    const restored = createGarageModal(undefined, 'blue', actions, { initialPaint, initialDraft: draft, restoreTab: 'collection' })
    expect(restored.dataset.garageView).toBe('collection')
    click(restored, 'garage-sell-sr')
    expect(openStore).toHaveBeenLastCalledWith('blue', draft, true)
    expect(actions.save).not.toHaveBeenCalled()
  })

  it.each([SLEIGH_SKIN_ID, studioSkinId('green:fixed', 'e'.repeat(64))] as const)(
    'keeps fixed artwork %s and shows why owned Metallic cannot be displayed', skin => {
      const bitmap = document.createElement('img')
      const lookup = vi.spyOn(bitmapArt, 'getVehicleBodyBitmap').mockReturnValue(bitmap)
      const studioArt = vi.spyOn(bitmapArt, 'studioVehicleArt').mockReturnValue({ id: skin, car: 'green', bitmap, source: bitmap, mask: undefined, bounds: bitmapArt.vehicleBitmapBounds('green') })
      const mask = vi.spyOn(paintArt, 'canApplyVehicleFinish').mockReturnValue(false)
      const painter = vi.spyOn(paintArt, 'createPaintedVehicleBitmap').mockReturnValue(document.createElement('canvas'))
      const ledger = { ...newQuestLedger(0), paintGarage: {
        green: { owned: ['yellow'], equipped: 'yellow' }, red: { owned: ['gold'], equipped: 'gold' },
      } } as const
      const shop = { coins: 0, owned: [{ car: 'green', item: 'metallic' }, { car: 'green', item: 'neon' }],
        equipped: { green: { finish: 'metallic', neon: 'gold' } } } as const
      const body = skin === SLEIGH_SKIN_ID ? { sleighSkin: 'equipped' as const } : { studioSkins: { [skin]: 'equipped' as const } }
      try {
        const modal = createGarageModal(undefined, 'green', { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, {
          initialPaint: { ledger, shop, error: null, ...body }, restoreTab: 'paint',
        })
        expect(lookup).toHaveBeenCalledWith('green', skin)
        expect(painter).not.toHaveBeenCalled()
        expect(modal.querySelector('.garage-paint-equipped')?.textContent).toBe('Fixed artwork')
        expect(modal.querySelector('.garage-appearance-finish')?.textContent).toBe('Metallic · hidden on this body')
        expect(modal.querySelector('.garage-appearance-neon')?.textContent).toBe('Gold')
      } finally {
        lookup.mockRestore(); studioArt.mockRestore(); mask.mockRestore(); painter.mockRestore()
      }
    },
  )

  it('keeps independent drafts, prevents overspending and saves with unspent points', () => {
    const save = vi.fn()
    const modal = createGarageModal(undefined, 'red', { close: vi.fn(), save })
    const control = (action: string): HTMLButtonElement => {
      const result = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!result) throw new Error(`Missing control: ${action}`)
      return result
    }
    const index = () => control('garage-minus-speed').closest('.garage-stat-row')?.querySelector('.garage-stat-label')?.textContent
    expect(index()).toBe('Top speed')
    expect(modal.querySelector('.garage-tune-details')?.textContent).toContain('Top speed · Saved 337 u/s · Asphalt speed cap')
    expect(control('garage-plus-speed').disabled).toBe(true)
    for (let i = 0; i < 4; i++) control('garage-minus-acceleration').click()
    control('garage-minus-braking').click()
    for (let i = 0; i < 5; i++) control('garage-plus-speed').click()
    expect(index()).toBe('Top speed')
    expect(modal.querySelector('.garage-tune-details')?.textContent).toContain('Top speed · 5 → 10 points · Saved 337 u/s → Draft 382 u/s')
    expect(control('garage-plus-speed').disabled).toBe(true)
    expect(control('garage-plus-braking').disabled).toBe(true)
    control('garage-car-yellow').click()
    expect(index()).toBe('Top speed')
    expect(control('garage-plus-speed').disabled).toBe(true)
    expect(control('garage-save').disabled).toBe(false)
    control('garage-car-red').click()
    expect(index()).toBe('Top speed')
    control('garage-save').click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS, red: { ...DEFAULT_PLAYER_BUILDS.red, speed: 10, acceleration: 1, braking: 4 } }, 'red')
    control('garage-minus-speed').click()
    expect(modal.querySelector('.garage-tune-details')?.textContent).toContain('Top speed · 10 → 9 points · Saved 382 u/s → Draft 373 u/s')
    control('garage-reset').click()
    control('garage-save').click()
    expect(save).toHaveBeenLastCalledWith(DEFAULT_PLAYER_BUILDS, 'red')
  })
  it('keeps the selected car, unfinished performance draft and active Paint tab across a paint purchase', () => {
    const select = vi.fn()
    const save = vi.fn()
    const ledger = { ...newQuestLedger(Date.UTC(2026, 10, 23)), balance: 100, inventory: { ...createPaintInventory(), violet: 100 } }
    const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save, paint: select }, { notice: null, initialPaint: { ledger, error: null } })
    const control = (action: string) => {
      const result = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!result) throw new Error(`Missing control: ${action}`)
      return result
    }
    control('garage-minus-braking').click()
    control('garage-paint-tab').click()
    expect(control('garage-save').hidden).toBe(true)
    expect(control('paint-blue-cyan').disabled).toBe(true)
    expect(Array.from(modal.querySelectorAll('.garage-paint-choice')).map(item => item.getAttribute('data-paint-rarity')))
      .toEqual(['Common', 'Uncommon', 'Rare', 'Super rare'])
    expect(control('paint-blue-violet').textContent).toContain('Rare · 9%')
    expect(control('paint-blue-violet').textContent).toContain('100/30 cans')
    expect(Array.from(modal.querySelectorAll('.garage-mode-tabs button'), item => item.textContent)).toEqual(['Tune', 'Appearance', 'Racers'])
    expect(control('garage-collection-tab').closest('.modal-header')).not.toBeNull()
    control('garage-collection-tab').click()
    expect(control('garage-paint-tab').getAttribute('aria-pressed')).toBe('true')
    const collection = modal.querySelector<HTMLElement>('.garage-collection-panel')
    expect(collection?.hidden).toBe(false)
    const violet = collection?.querySelector('.paint-collection-item[data-paint-color="violet"]')
    expect(violet?.textContent).toContain('Ready to unlock')
    expect(modal.querySelector('.garage-layout')?.hasAttribute('hidden')).toBe(true)
    control('garage-collection-back').click()
    expect(control('garage-car-blue').dataset.draftState).toBe('edited')
    control('paint-blue-violet').click()
    expect(select).toHaveBeenCalledWith('blue', 'violet')
    expect(refreshGarageModal(modal, { ledger: { ...ledger, balance: 0, inventory: createPaintInventory(),
      paintGarage: { blue: { owned: ['violet'], equipped: 'violet' } } }, error: null }, null)).toBe(true)
    expect(control('garage-paint-tab').getAttribute('aria-pressed')).toBe('true')
    expect(control('paint-blue-violet').getAttribute('aria-pressed')).toBe('true')
    expect(modal.querySelector('[data-action="paint-blue-factory"]')).toBeNull()
    expect(control('paint-blue-violet').disabled).toBe(false)
    control('paint-blue-violet').click()
    expect(select).toHaveBeenLastCalledWith('blue', 'factory')
    expect(control('garage-car-blue').dataset.draftState).toBe('edited')
    control('garage-performance-tab').click()
    control('garage-plus-speed').click()
    control('garage-save').click()
    expect(save).toHaveBeenCalledWith({ ...DEFAULT_PLAYER_BUILDS,
      blue: { ...DEFAULT_PLAYER_BUILDS.blue, speed: 6, braking: 4 } }, 'blue')
  })
  it.each(['blue', 'yellow'] as const)('shows factory-relative added and removed points for %s, including saved builds', car => {
    const factory = DEFAULT_PLAYER_BUILDS[car]
    const builds = { ...DEFAULT_PLAYER_BUILDS, [car]: { ...factory, speed: factory.speed + 1, braking: factory.braking - 1 } }
    const modal = createGarageModal(builds, car, { close: vi.fn(), save: vi.fn() })
    const control = (action: string) => {
      const result = modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
      if (!result) throw new Error(`Missing control: ${action}`)
      return result
    }
    const segments = (attribute: PlayerAttribute) =>
      Array.from(control(`garage-minus-${attribute}`).closest('.garage-stat-row')?.querySelectorAll('.garage-stat-meter span') ?? [], segment => segment.className)
    const stock = (points: number) => [...Array(points).fill('filled'), ...Array(10 - points).fill('')]
    expect(segments('speed')).toEqual([...Array(factory.speed).fill('filled'), 'added', ...Array(9 - factory.speed).fill('')])
    expect(segments('braking')).toEqual([...Array(factory.braking - 1).fill('filled'), 'removed', ...Array(10 - factory.braking).fill('')])
    control('garage-minus-speed').click()
    control('garage-plus-braking').click()
    expect(segments('speed')).toEqual(stock(factory.speed))
    expect(segments('braking')).toEqual(stock(factory.braking))
    control('garage-minus-braking').click()
    control('garage-plus-speed').click()
    control('garage-reset').click()
    expect(segments('speed')).toEqual(stock(factory.speed))
    expect(segments('braking')).toEqual(stock(factory.braking))
  })
  it('keeps the panel compact while retaining actionable errors and close behavior', () => {
    const close = vi.fn()
    const modal = createGarageModal(DEFAULT_PLAYER_BUILDS, 'yellow', { close, save: vi.fn() }, { notice: 'Save failed' })
    expect(modal.querySelector('[data-action="garage-car-yellow"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(modal.textContent).not.toContain('Ready to save')
    expect(modal.textContent).not.toContain('Modified builds compete')
    expect(modal.querySelector('.garage-preview-note')).toBeNull()
    expect(modal.querySelector('[role="alert"]')?.textContent).toBe('Save failed')
    modal.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.click()
    expect(close).toHaveBeenCalledOnce()
  })
})


it('keeps cloud paint mutations disabled while syncing and exposes owned racer outfits in Garage', () => {
  const outfit = vi.fn()
  const paint = vi.fn()
  const ledger = { ...newQuestLedger(500), balance: 100, inventory: { ...createPaintInventory(), violet: 100 } }
  const snapshot = { ledger, error: null, source: 'cloud' as const, ownedOutfits: ['blue:night'], equippedOutfits: { blue: 'blue:default' } }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint, outfit }, { notice: null, showCards: true,
    initialPaint: { ...snapshot, equippedOutfits: { blue: 'blue:night' }, readOnly: true } })
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  control('garage-paint-tab').click()
  expect(control('paint-blue-violet').disabled).toBe(true)
  control('paint-blue-violet').click()
  expect(paint).not.toHaveBeenCalled()
  control('garage-outfit-tab').click()
  expect(control('garage-clear-avatar').disabled).toBe(true)
  refreshGarageModal(modal, snapshot, null)
  control('garage-paint-tab').click()
  expect(control('paint-blue-violet').disabled).toBe(false)
  control('garage-outfit-tab').click()
  control('garage-outfit-blue:night').click()
  expect(outfit).toHaveBeenCalledWith('blue', 'blue:night')
})

it('previews the four Legendary racers and preserves legacy podium entitlement without a duplicate', () => {
  const outfit = vi.fn()
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), outfit }, { notice: null, showCards: true,
    initialPaint: { ledger: newQuestLedger(0), error: null, ownedOutfits: ['blue:world-cup-racer', 'red:podium-racer'] } })
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  control('garage-outfit-tab').click()
  expect(modal.querySelector('.racer-collection')?.textContent).toContain('Cards earned in Weekly Cup events appear here.')
  expect(modal.querySelector('.garage-racer-card[data-locked="true"] > .racer-preview')).not.toBeNull()
  expect(modal.querySelector('.racer-preview')?.getAttribute('alt')).toContain('locked')
  expect(control('garage-outfit-blue:s1-legendary').disabled).toBe(true)
  expect(control('garage-outfit-blue:s1-legendary').textContent).toContain('Locked')
  expect(modal.querySelector('[data-reward-kind="avatar"]')).toBeNull()
  expect(modal.querySelector('[data-action="garage-outfit-blue:world-cup-racer"]')).toBeNull()
  control('garage-car-red').click()
  expect(modal.querySelector('.garage-racer-card[data-locked="false"] > .racer-preview')).not.toBeNull()
  expect(modal.querySelector('.racer-preview')?.getAttribute('alt')).not.toContain('locked')
  control('garage-outfit-red:s1-legendary').click()
  expect(outfit).toHaveBeenCalledWith('red', 'red:s1-legendary')
  for (const car of ['green', 'yellow']) {
    control(`garage-car-${car}`).click()
    expect(modal.querySelector('.garage-racer-card[data-locked="true"] > .racer-preview')).not.toBeNull()
    expect(control(`garage-outfit-${car}:s1-legendary`).disabled).toBe(true)
  }
})

it('refreshes a legacy podium entitlement as one owned Legendary racer without an invented card reveal', () => {
  const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [] as string[] }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), outfit: vi.fn() }, { notice: null, initialPaint: snapshot, showCards: true })
  modal.querySelector<HTMLButtonElement>('[data-action="garage-outfit-tab"]')?.click()
  const owned = { ...snapshot, ownedOutfits: ['blue:podium-racer', 'blue:s1-legendary'] }
  refreshGarageModal(modal, owned, null)
  expect(modal.querySelector('.racer-reveal-card')).toBeNull()
  expect(modal.querySelectorAll('.garage-racer-card')).toHaveLength(1)
  expect(modal.querySelector('.racer-preview')?.getAttribute('src')).toContain('legendary.webp')
  expect(modal.querySelector<HTMLButtonElement>('[data-action="garage-outfit-blue:s1-legendary"]')?.disabled).toBe(false)
})

it('reveals an earned Legendary card and keeps the best rank with repeat Cup history', () => {
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const first = { week, car, rank: 3, entrants: 100, revealed: false }
  const best = { ...first, week: week + 28, rank: 1, revealed: true }
  const id = awardOutfit(first)
  const outfit = vi.fn()
  const modal = createGarageModal(undefined, car, { close: vi.fn(), save: vi.fn(), outfit }, { notice: null,
    initialPaint: { ledger: newQuestLedger(0), error: null, ownedOutfits: [id], racerCards: [first, best] }, showCards: true })
  const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  expect(action(`garage-inspect-${id}`)?.getAttribute('aria-label')).toContain('World #1')
  expect(modal.querySelector('.racer-collection-rank')?.textContent).toBe('World #1')
  expect(modal.querySelector('.racer-collection-rarity')?.textContent).toBe('Legendary')
  expect(modal.querySelector<HTMLDetailsElement>('.racer-collection details')?.open).toBe(false)
  expect(modal.querySelector('.racer-collection details')?.textContent).not.toContain('World #3')
  action('garage-reveal-racer')?.click()
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
  action('racer-reveal-flip')?.click()
  expect(modal.querySelector('.racer-card-rank')?.textContent).toBe('World #3')
  expect(modal.querySelector('.racer-reveal-front img')?.getAttribute('src')).toContain('legendary.webp')
  action('racer-reveal-equip')?.click()
  expect(outfit).toHaveBeenCalledWith(car, id, week)
})


it('prioritizes the equipped collectible and shows the account avatar across selected cars', () => {
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const award = { week, car, rank: 1, entrants: 100, revealed: true }
  const id = awardOutfit(award)
  const podium = `${car}:podium-racer`
  const outfit = vi.fn()
  const modal = createGarageModal(undefined, car, { close: vi.fn(), save: vi.fn(), outfit }, { notice: null,
    initialPaint: { ledger: newQuestLedger(0), error: null, ownedOutfits: [id, podium],
      equippedOutfits: { [car]: id }, racerCards: [award] }, showCards: true })
  const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  const collection = modal.querySelector('.garage-racer-collection')
  expect(modal.querySelector('.garage-equipped-avatar-art')).not.toBeNull()
  expect(collection?.textContent).toContain('Displayed at home')
  expect(action('garage-clear-avatar')).not.toBeNull()
  action('garage-clear-avatar')?.click()
  expect(outfit).toHaveBeenCalledWith(car, `${car}:default`)
  expect(collection?.firstElementChild?.textContent).toContain('racer collection')
  expect(collection?.querySelector('.racer-collection-card[data-equipped="true"]')?.textContent).toContain('Displayed')
  expect(collection?.querySelector('.garage-racer-card')).toBeNull()
  expect(action('garage-reveal-racer')).toBeNull()
  action('garage-car-yellow')?.click()
  expect(collection?.firstElementChild?.textContent).toContain('Yellow racer collection')
  expect(collection?.querySelector('.garage-equipped-avatar')?.textContent).toContain('Displayed at home')
})

it('inspects existing racer cards without starting a new reward reveal', () => {
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const award = { week, car, rank: 1, entrants: 100, revealed: true }
  const id = awardOutfit(award)
  const podium = `${car}:podium-racer`
  const modal = createGarageModal(undefined, car, { close: vi.fn(), save: vi.fn(), outfit: vi.fn() }, { notice: null,
    initialPaint: { ledger: newQuestLedger(0), error: null, ownedOutfits: [id, podium],
      equippedOutfits: { [car]: id }, racerCards: [award] }, showCards: true })
  const action = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  action(`garage-inspect-${id}`)?.click()
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('true')
  expect(action('racer-reveal-equip')?.hidden).toBe(true)
  expect(modal.hasAttribute('data-card-viewer')).toBe(true)
  expect(modal.querySelector<HTMLElement>('.garage-mode-tabs')?.hidden).toBe(true)
  expect(modal.querySelector<HTMLElement>('.garage-workspace')?.hidden).toBe(true)
  expect(action('racer-reveal-flip')?.textContent).toBe('Back to collection')
  action('racer-reveal-flip')?.click()
  expect(modal.hasAttribute('data-card-viewer')).toBe(false)
  expect(modal.querySelector<HTMLElement>('.garage-workspace')?.hidden).toBe(false)
  expect(action(`garage-reveal-avatar-${car}`)).toBeNull()
  expect(modal.querySelector('.garage-racer-card')).toBeNull()
})

it('automatically charges and flips an earned card without acknowledging it before Continue', () => {
  vi.useFakeTimers()
  const frames: FrameRequestCallback[] = []
  const raf = vi.spyOn(window, 'requestAnimationFrame').mockImplementation(callback => frames.push(callback))
  const close = vi.fn()
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const reveal = createRacerReveal(car, close, { week, car, rank: 3, entrants: 100, revealed: false }, { equip: undefined, autoReveal: true })
  document.body.append(reveal)
  try {
    const card = reveal.querySelector('.racer-reveal-card')
    expect(card?.getAttribute('data-revealed')).toBe('false')
    requireFixture(frames.shift())(0)
    requireFixture(frames.shift())(16)
    expect(card?.getAttribute('data-revealed')).toBe('false')
    expect(reveal.dataset.celebration).toBe('charge')
    vi.advanceTimersByTime(1400)
    expect(card?.getAttribute('data-revealed')).toBe('true')
    expect(card?.getAttribute('data-instant')).toBe('false')
    vi.advanceTimersByTime(550)
    expect(reveal.querySelector<HTMLElement>('.reward-paired-portrait')?.hidden).toBe(false)
    expect(close).not.toHaveBeenCalled()
    requireFixture(reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')).click()
    expect(close).toHaveBeenCalledOnce()
  } finally {
    reveal.remove()
    raf.mockRestore()
    vi.useRealTimers()
  }
})


it('hides Vintage until cloud ownership arrives and only offers it on Yellow', () => {
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, source: 'cloud' as const }
  const modal = createGarageModal(undefined, 'yellow', { close: vi.fn(), save: vi.fn(), outfit, paint: vi.fn() }, { notice: null, initialPaint: snapshot })
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  control('garage-paint-tab').click()
  expect(modal.querySelector('.garage-skin-section')).toBeNull()
  refreshGarageModal(modal, { ...snapshot, vintageSkin: 'owned' }, null)
  expect(control('garage-vintage-skin').querySelector('.garage-skin-preview')).not.toBeNull()
  expect(control('garage-vintage-skin').querySelector('.garage-car-art')).toBeNull()
  expect(control('garage-vintage-skin').disabled).toBe(false)
  expect(control('garage-vintage-skin').textContent).toContain('Equip')
  control('garage-vintage-skin').click()
  expect(outfit).toHaveBeenLastCalledWith('yellow', 'yellow:vintage')
  refreshGarageModal(modal, { ...snapshot, vintageSkin: 'equipped' }, null)
  expect(control('garage-vintage-skin').getAttribute('aria-pressed')).toBe('true')
  expect(control('garage-vintage-skin').textContent).toContain('Tap to restore stock')
  expect(modal.querySelector('.garage-art-slot img')?.getAttribute('alt')).toBe('Vintage 1920')
  control('garage-vintage-skin').click()
  expect(outfit).toHaveBeenLastCalledWith('yellow', 'yellow:stock-vehicle')
  control('garage-car-blue').click()
  expect(modal.querySelector('[data-action="garage-vintage-skin"]')).toBeNull()
})

it('uses the earned seasonal avatar rarity in the same reveal and never equips an unowned reward', () => {
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [] as string[] }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), outfit }, { notice: null, initialPaint: snapshot, showCards: true })
  const reward = { outfitId: 'blue:winter', label: 'Winter', rarity: 'Super Rare' as const }
  refreshGarageModal(modal, { ...snapshot, ownedOutfits: [reward.outfitId], avatarRewards: [reward] }, null)
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Super Rare')
  modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
  expect(modal.querySelector('[data-reward-kind="avatar"]')?.textContent).toContain('Winter')
  modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.click()
  expect(outfit).toHaveBeenCalledWith('blue', reward.outfitId)
  refreshGarageModal(modal, snapshot, null)
  expect(modal.querySelector('[data-action="garage-reveal-seasonal-blue:winter"]')).toBeNull()
})

it('distinguishes equipped, owned, locked and affordable paints without duplicating inventory progress', () => {
  const ledger = { ...newQuestLedger(Date.UTC(2026, 10, 23)), balance: 124,
    inventory: { ...createPaintInventory(), violet: 24, turquoise: 100 },
    paintGarage: { blue: { owned: ['cyan' as const, 'silver' as const], equipped: 'silver' as const } } }
  const paint = vi.fn()
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint, history: vi.fn() }, { notice: null,
    initialPaint: { ledger, error: null, source: 'cloud' } })
  const control = (name: string) => {
    const node = modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
    if (!node) throw new Error(`Missing control: ${name}`)
    return node
  }
  control('garage-paint-tab').click()
  const silver = control('paint-blue-silver')
  expect(modal.querySelector('.garage-paint-equipped')?.textContent).toBe('Silver · Super rare')
  expect(silver.dataset.paintState).toBe('equipped')
  expect(silver.getAttribute('aria-pressed')).toBe('true')
  expect(silver.querySelector('progress')).toBeNull()
  expect(control('paint-blue-cyan').dataset.paintState).toBe('owned')
  expect(control('paint-blue-violet').dataset.paintState).toBe('locked')
  expect(control('paint-blue-violet').querySelector('progress')?.value).toBe(24)
  expect(control('paint-blue-violet').disabled).toBe(true)
  expect(control('paint-blue-turquoise').dataset.paintState).toBe('available')
  expect(control('paint-blue-turquoise').disabled).toBe(false)
  silver.click()
  expect(paint).toHaveBeenCalledWith('blue', 'factory')
  control('garage-collection-tab').click()
  const collection = modal.querySelector('.paint-collection')
  expect(collection?.textContent).toContain('2/16 colors unlocked')
  expect(collection?.querySelector('[data-paint-car="yellow"] .paint-collection-car-name')?.textContent).toBe('Pickup')
  expect(collection?.querySelectorAll('.paint-collection-car-art')).toHaveLength(4)
  expect(collection?.querySelectorAll('progress')).toHaveLength(14)
  const item = collection?.querySelector('[data-paint-color="silver"]')
  expect(item?.textContent).toContain('Unlocked')
  expect(item?.querySelector('progress')).toBeNull()
  expect(control('garage-paint-history').getAttribute('aria-label')).toBe('Reward history')
  control('garage-collection-back').click()
  expect(control('garage-paint-tab').getAttribute('aria-pressed')).toBe('true')
})

it('opens transaction history directly from Appearance and returns there without opening collection', async () => {
  const history = vi.fn(async () => ({ items: [], unread: 0 }))
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn(), history }, { notice: null,
    initialPaint: { ledger: newQuestLedger(0), error: null, source: 'cloud' } })
  const control = (name: string) => modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`)
  control('garage-paint-tab')?.click()
  expect(history).not.toHaveBeenCalled()
  expect(control('garage-appearance-history')?.getAttribute('aria-label')).toBe('Reward history')
  control('garage-appearance-history')?.click()
  await vi.waitFor(() => expect(modal.textContent).toContain('No transactions yet.'))
  expect(modal.dataset.garageView).toBe('history')
  expect(control('paint-history-back')?.textContent).toBe('Back to appearance')
  control('paint-history-back')?.click()
  expect(modal.dataset.garageView).toBe('paint')
  expect(history).toHaveBeenCalledOnce()
})

it('shows synchronization as status, but keeps genuine inventory failures accessible', () => {
  const snapshot = { ledger: newQuestLedger(0), source: 'cloud' as const, readOnly: true,
    error: 'Synchronizing cloud inventory…' }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn() }, { notice: null, initialPaint: snapshot })
  modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')?.click()
  expect(modal.querySelector('.garage-paint-wallet[role="status"]')?.textContent).toBe('Syncing…')
  expect(modal.querySelector('.garage-paint-choices [role="alert"]')).toBeNull()
  expect(modal.querySelector<HTMLButtonElement>('[data-action="paint-blue-cyan"]')?.disabled).toBe(true)
  refreshGarageModal(modal, { ...snapshot, error: 'Cloud connection failed' }, null)
  expect(modal.querySelector('.garage-paint-choices [role="alert"]')?.textContent).toBe('Cloud connection failed')
})

it('uses a screen Back button and protects dirty tuning drafts from accidental navigation', () => {
  const close = vi.fn()
  const save = vi.fn(() => true)
  const screen = createGarageModal(undefined, 'blue', { close, save })
  const control = (action: string) => requireFixture(screen.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  expect(screen.querySelector('[role="dialog"]')).toBeNull()
  expect(screen.querySelector('.modal-header')?.firstElementChild).toBe(control('close-dialog'))
  expect(control('close-dialog').getAttribute('aria-label')).toBe('Back')
  control('garage-minus-braking').click()
  control('close-dialog').click()
  expect(close).not.toHaveBeenCalled()
  expect(screen.querySelector<HTMLElement>('.garage-leave-confirmation')?.hidden).toBe(false)
  control('garage-keep-editing').click()
  expect(control('garage-save').disabled).toBe(false)
  control('garage-save').click()
  expect(close).not.toHaveBeenCalled()
  expect(screen.querySelector('.garage-save-status')?.textContent).toBe('All changes saved')
  control('close-dialog').click()
  expect(close).toHaveBeenCalledOnce()
})


it('keeps fullscreen inspection open through inventory refresh and uses the screen Back action to return', () => {
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const award = { week, car, rank: 1, entrants: 100, revealed: true }
  const id = awardOutfit(award)
  const close = vi.fn()
  const acknowledge = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [id], racerCards: [award] }
  const modal = createGarageModal(undefined, car, { close, save: vi.fn(), revealCard: acknowledge }, { initialPaint: snapshot, showCards: true })
  const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
  action(`garage-inspect-${id}`).click()
  const viewer = modal.querySelector('.garage-card-viewer')
  refreshGarageModal(modal, { ...snapshot }, null)
  expect(modal.querySelector('.garage-card-viewer')).toBe(viewer)
  action('close-dialog').click()
  expect(modal.querySelector('.garage-card-viewer')).toBeNull()
  expect(action(`garage-inspect-${id}`)).toBeDefined()
  expect(close).not.toHaveBeenCalled()
  expect(acknowledge).not.toHaveBeenCalled()
})

it('browses only revealed owned cards and does not grant an avatar when swiping or moving between cards', () => {
  const week = PODIUM_CUP_START
  const car = weeklyCup(week).car
  const first = { week, car, rank: 1, entrants: 100, revealed: true }
  const second = { week: week + 28, car, rank: 10, entrants: 100, revealed: true }
  const locked = { week: week + 56, car, rank: 30, entrants: 100, revealed: false }
  const outfit = vi.fn()
  const acknowledge = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [awardOutfit(first), awardOutfit(second), awardOutfit(locked)], racerCards: [first, second, locked] }
  const modal = createGarageModal(undefined, car, { close: vi.fn(), save: vi.fn(), outfit, revealCard: acknowledge }, { initialPaint: snapshot, showCards: true })
  const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
  action(`garage-inspect-${awardOutfit(first)}`).click()
  expect(action('racer-card-next').disabled).toBe(true)
  action('racer-card-previous').click()
  expect(modal.querySelector('.racer-card-rank')?.textContent).toBe('World #10')
  expect(action('racer-card-previous').disabled).toBe(true)
  action('racer-card-next').click()
  expect(modal.querySelector('.racer-card-rank')?.textContent).toBe('World #1')
  expect(outfit).not.toHaveBeenCalled()
  expect(acknowledge).not.toHaveBeenCalled()
})

it('opens reward history from Racers and returns to Racers on Back', async () => {
  const history = vi.fn(async () => ({ items: [] }))
  const progressionHistory = vi.fn(async () => ({ races: [], cups: [] }))
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), paint: vi.fn(), history, progressionHistory },
    { initialPaint: { ledger: newQuestLedger(0), error: null, source: 'cloud' }, showCards: true })
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  expect(history).not.toHaveBeenCalled()
  expect(progressionHistory).not.toHaveBeenCalled()
  control('garage-racer-history').click()
  await vi.waitFor(() => expect(modal.textContent).toContain('No progression receipts yet.'))
  expect(history).toHaveBeenCalledOnce()
  expect(progressionHistory).toHaveBeenCalledOnce()
  expect(control('paint-history-back').textContent).toBe('Back to racers')
  control('paint-history-back').click()
  expect(modal.dataset.garageView).toBe('outfits')
})

it('hides Monster Truck until owned and supports equipping and restoring stock', () => {
  const outfit = vi.fn()
  const snapshot = { ledger: newQuestLedger(0), error: null, source: 'cloud' as const }
  const modal = createGarageModal(undefined, 'green', { close: vi.fn(), save: vi.fn(), outfit, paint: vi.fn() }, { notice: null, initialPaint: snapshot })
  const control = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  control('garage-paint-tab').click()
  expect(modal.querySelector('[data-action="garage-monster-truck-skin"]')).toBeNull()
  refreshGarageModal(modal, { ...snapshot, monsterTruckSkin: 'owned' }, null)
  expect(control('garage-monster-truck-skin').disabled).toBe(false)
  expect(control('garage-monster-truck-skin').textContent).toContain('Equip')
  control('garage-monster-truck-skin').click()
  expect(outfit).toHaveBeenLastCalledWith('green', 'green:monster-truck')
  refreshGarageModal(modal, { ...snapshot, monsterTruckSkin: 'equipped' }, null)
  expect(control('garage-monster-truck-skin').getAttribute('aria-pressed')).toBe('true')
  expect(control('garage-monster-truck-skin').textContent).toContain('Tap to restore stock')
  expect(modal.querySelector('.garage-art-slot img')?.getAttribute('alt')).toBe('Monster Truck 1980')
  control('garage-monster-truck-skin').click()
  expect(outfit).toHaveBeenLastCalledWith('green', 'green:stock-vehicle')
  control('garage-car-blue').click()
  expect(modal.querySelector('[data-action="garage-monster-truck-skin"]')).toBeNull()
})

it('shows gifted Legendary cards with Legendary artwork and no Cup placement', () => {
  const outfit = vi.fn()
  const reward = { outfitId: 'blue:s1-legendary', label: 'Legendary racer card', rarity: 'Legendary' as const }
  const snapshot = { ledger: newQuestLedger(0), error: null, ownedOutfits: [reward.outfitId], avatarRewards: [reward] }
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn(), outfit }, { notice: null, initialPaint: snapshot, showCards: true })
  const tile = requireFixture(modal.querySelector<HTMLElement>('.racer-collection-card'))
  expect(tile.textContent).toContain('Gifted card')
  expect(tile.textContent).not.toContain('World #')
  expect(tile.querySelector('img')?.getAttribute('src')).toContain('legendary.webp')
  expect(modal.querySelector('.garage-racer-card')).toBeNull()
  requireFixture(tile.querySelector<HTMLButtonElement>('[data-action="garage-reveal-seasonal-blue:s1-legendary"]')).click()
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
  expect(modal.querySelector('.racer-reveal-front img')?.getAttribute('src')).toContain('legendary.webp')
  expect(modal.querySelector('.racer-reveal')?.textContent).toContain('Gifted Legendary racer card')
  expect(modal.querySelector('.racer-reveal')?.textContent).not.toContain('World #')
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')).click()
  expect(outfit).toHaveBeenCalledWith('blue', reward.outfitId)
})


it('keeps the production Garage focused on tuning, paint and reactions', () => {
  const modal = createGarageModal(undefined, 'blue', { close: vi.fn(), save: vi.fn() }, {
    initialPaint: { ledger: newQuestLedger(0), error: null },
  })
  const outfitTab = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-outfit-tab"]'))
  expect(outfitTab.hidden).toBe(true)
  expect(Array.from(modal.querySelectorAll('.garage-mode-tabs button:not([hidden])'), item => item.textContent))
    .toEqual(['Tune', 'Appearance'])
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')).click()
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="garage-collection-tab"]')).click()
  expect(modal.querySelector<HTMLElement>('.garage-collection-panel')?.hidden).toBe(false)
})
