import type { AppSnapshot } from '@/application/appState'
import { isShopEffect } from '@/domain/progression/shopCatalog'
import { shopEffectColor, shopTrialItem, type ShopAppearance } from '@/domain/progression/shopAppearance'
import type { ShopReceipt } from '@/domain/progression/shopCommand'
import { createPlayerBuilds } from '@/domain/race/playerStatAllocation'
import { showShopReveal } from './components/shopReveal'
import { garageShopTrialActions } from './garageShopTrialActions'
import { createShopModal, refreshShopModal, type ShopStorefrontModel } from './modals/shopModal'
import { selectedShopProduct, alreadyEquipped, equipmentForProduct } from './modals/shopProducts'
import { ShopSession } from './shopSession'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

type Store = Extract<AppSnapshot['overlay'], { type: 'garage' }>

interface StorefrontContext {
  readonly controller: UiControllerPort
  readonly runtime: UiRuntime
  readonly overlay: Store
  readonly close: () => void
  readonly secureAccount: () => void
}

/** The Shop shares the Garage return path and keeps the player’s unsaved tuning draft. */
export class ShopPresenter {
  readonly root: HTMLElement
  private readonly lifetime = new AbortController()
  private readonly session: ShopSession
  private readonly trial: ReturnType<typeof garageShopTrialActions>
  private cleanup: (() => void) | undefined
  private reveal: (() => void) | undefined

  constructor(private readonly context: StorefrontContext) {
    const { controller, runtime, overlay, close, secureAccount } = context
    const state = controller.snapshot()
    this.session = new ShopSession(runtime.cloudProgress, () => { this.refresh() })
    this.trial = garageShopTrialActions(state, controller, runtime.cloudProgress, this.lifetime.signal)
    const drive = this.trial.shopTestDrive
    const builds = createPlayerBuilds(overlay.draft ?? state.preferences.playerBuilds)
    this.root = createShopModal(this.model(), {
      close, secureAccount,
      registerCleanup: cleanup => { this.cleanup = cleanup },
      refreshOffers: () => { void this.session.load() },
      ...(drive ? { testDrive: (look: ShopAppearance, signal: AbortSignal) => drive(look, builds, signal) } : {}),
      submit: async (request, signal) => {
        const result = await this.session.submit(request, signal)
        if (!this.session.active()) return { ok: false, message: 'Account changed.' }
        return { ...result, model: this.model() }
      },
      purchaseConfirmed: (receipt, look) => queueMicrotask(() => this.celebrate(receipt, look)),
    })
    const { signal } = this.lifetime
    const reconnect = () => { if (!document.hidden) void this.session.load() }
    window.addEventListener('online', reconnect, { signal })
    document.addEventListener('visibilitychange', reconnect, { signal })
    void this.session.load()
  }

  private model(): ShopStorefrontModel {
    const { overlay, controller } = this.context
    const look = overlay.restoreShop
    const item = look && shopTrialItem(look)
    const car = overlay.car ?? controller.snapshot().preferences.car
    return {
      ...this.session.model(car), trialUnavailable: this.trial.shopTrialUnavailable,
      item, color: shopEffectColor(look, item),
      startInExchange: overlay.shop === 'collection' && !look,
    }
  }

  private celebrate(receipt: ShopReceipt, appearance: ShopAppearance): void {
    if (!this.session.active() || !this.root.isConnected || receipt.command.kind !== 'purchase') return
    const { runtime, controller } = this.context
    const { key } = receipt.command
    this.reveal?.()
    this.reveal = showShopReveal(this.root, {
      receipt, appearance, feedback: runtime.feedback, playVictoryFireworks: runtime.playVictoryFireworks,
      quality: controller.snapshot().preferences.graphicsQuality ?? 'medium',
      onDone: () => { this.reveal = undefined; this.refresh() },
      onEquip: async () => {
        const model = this.model()
        const color = shopEffectColor(appearance, key.item)
        const selected = selectedShopProduct(model, key, color)
        if (!selected.owned) throw new Error('Refresh your balance before equipping this item.')
        if (isShopEffect(key.item) && (!color || selected.color !== color)) throw new Error('Choose an earned effect color first.')
        if (alreadyEquipped(selected)) return
        const equipment = equipmentForProduct(selected)
        const result = await this.session.submit({
          kind: 'equip', expectedRevision: model.revision, car: key.car, equipment,
        }, this.lifetime.signal)
        if (!result.ok) throw new Error(result.message)
      },
    })
  }

  refresh(): boolean {
    if (!this.session.active()) return false
    return Boolean(this.reveal) || refreshShopModal(this.root, this.model())
  }

  dispose(): void {
    this.lifetime.abort()
    this.session.dispose()
    this.reveal?.()
    this.cleanup?.()
  }
}
