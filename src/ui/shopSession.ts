import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { ShopConflict } from '@/application/progression/shopClient'
import type { CarId } from '@/domain/carId'
import { newQuestLedger } from '@/domain/progression/quests'
import { DEFAULT_SHOP_CONFIG, type ShopConfig } from '@/domain/progression/shopOffers'
import { emptyShopWallet } from '@/domain/progression/shopWallet'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import type { ShopStorefrontModel, ShopStorefrontRequest, ShopStorefrontResult } from './modals/shopModal'

const RECONNECT = 'Reconnect and reopen the Shop to check your latest balance.'
const OFFERS_POLL_MS = 60_000
const CHANGED = 'Your inventory or the offer changed. Review the new values and confirm again.'

function accountScope(cloud: CloudProgressPort | undefined): string {
  return JSON.stringify([cloud?.snapshot()?.userId, cloud?.accountEpoch?.(), cloud?.rehearsalKey?.()])
}

/** Scope prices, pending purchases and the displayed balance to the account that opened the Shop. */
export class ShopSession {
  private readonly scope: string
  private config: ShopConfig | undefined
  private message: string | undefined = 'Loading Shop…'
  private readonly lifetime = new AbortController()
  private writing = false
  private generation = 0
  private refreshTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly updated: () => void) {
    this.scope = accountScope(cloud)
    // Only published offers can be previewed before receipt recovery and account refresh.
    if (!this.blocker()) this.config = cloud?.shop?.lastPublishedConfig?.()
    if (this.config) this.message = 'Checking prices and inventory…'
  }

  active(): boolean {
    return !this.lifetime.signal.aborted && this.scope === accountScope(this.cloud)
  }

  dispose(): void {
    this.lifetime.abort()
    clearTimeout(this.refreshTimer)
  }

  private scheduleOfferRefresh(): void {
    clearTimeout(this.refreshTimer)
    if (!this.active() || !this.config || this.message) return
    this.refreshTimer = setTimeout(() => { void this.refreshOffers() }, OFFERS_POLL_MS)
  }

  private async refreshOffers(): Promise<void> {
    const { cloud, generation } = this
    if (!this.active() || !cloud?.shop || document.hidden || this.writing || this.blocker()) return
    try {
      const config = await cloud.shop.getConfig()
      if (!this.active() || this.writing || generation !== this.generation) return
      if (config.revision !== this.config?.revision) {
        this.config = config
        this.updated()
      }
    } catch {
      if (!this.active() || this.writing || generation !== this.generation) return
      this.message = 'Prices could not refresh. Reopen the Shop before spending.'
      this.updated()
    } finally {
      if (generation === this.generation) this.scheduleOfferRefresh()
    }
  }

  model(car: CarId): ShopStorefrontModel {
    const account = this.active() ? this.cloud?.snapshot() : undefined
    const progress = account?.progress
    const config = this.config ?? { ...DEFAULT_SHOP_CONFIG, listings: [] }
    return {
      car, accountScope: this.scope, config, guest: account?.accountKind === 'guest',
      ledger: progress?.ledger ?? newQuestLedger(Date.now()), wallet: progress?.shop ?? emptyShopWallet(),
      revision: progress?.revision ?? 0, skinForCar: selected => equippedVehicleSkin(progress ?? undefined, selected),
      unavailable: this.message ?? this.blocker(),
    }
  }

  private blocker(): string | undefined {
    const account = this.cloud?.snapshot()
    if (!account?.progress || !this.cloud?.shop || this.cloud.requiresReconnect?.()) return RECONNECT
    if (account.rehearsal || this.cloud.rehearsalKey?.()) return 'Leave season rehearsal to shop.'
    return undefined
  }

  async load(): Promise<void> {
    const { cloud } = this
    if (!this.active() || this.writing) return
    clearTimeout(this.refreshTimer)
    const id = ++this.generation
    this.message = this.blocker()
    if (!cloud?.shop || this.message) {
      this.updated()
      return
    }
    this.message = 'Checking your inventory…'
    try {
      await cloud.shop.recover()
      if (!this.active() || this.generation !== id) return
      await cloud.refresh(this.lifetime.signal, false)
      if (!this.active() || this.generation !== id) return
      const config = await cloud.shop.getConfig()
      if (!this.active() || this.generation !== id) return
      this.config = config
      this.message = undefined
    } catch (error) {
      if (!this.active() || this.generation !== id) return
      if (error instanceof ShopConflict) await this.requote(cloud)
      else this.message = RECONNECT
    }
    if (this.active() && this.generation === id) {
      this.scheduleOfferRefresh()
      this.updated()
    }
  }

  private async requote(cloud: CloudProgressPort): Promise<void> {
    this.message = RECONNECT
    try {
      await cloud.refresh(this.lifetime.signal, false)
      if (!this.active() || !cloud.shop) return
      this.config = await cloud.shop.getConfig()
      this.message = undefined
    } catch {
      this.message = 'Could not refresh prices. Reopen the Shop before confirming.'
    }
  }

  async submit(request: ShopStorefrontRequest, signal: AbortSignal): Promise<ShopStorefrontResult> {
    const { cloud } = this
    if (!this.active() || signal.aborted || this.writing || !cloud?.shop || this.message || this.blocker())
      return { ok: false, message: this.message ?? RECONNECT }
    this.writing = true
    this.generation++
    clearTimeout(this.refreshTimer)
    try {
      const receipt = await cloud.shop.submit({ ...request, operationId: crypto.randomUUID() })
      if (!this.active()) return { ok: false, message: RECONNECT }
      try {
        await cloud.refresh(this.lifetime.signal, false)
      } catch {
        this.message = 'Saved. Reconnect to refresh your balance before your next action.'
      }
      return { ok: true, receipt }
    } catch (error) {
      if (!this.active()) return { ok: false, message: RECONNECT }
      if (error instanceof ShopConflict) {
        await this.requote(cloud)
        return { ok: false, message: this.message ?? CHANGED }
      }
      this.message = 'Confirmation interrupted. Reopen the Shop to check the receipt.'
      return { ok: false, message: this.message }
    } finally {
      this.writing = false
      this.scheduleOfferRefresh()
      if (this.active()) this.updated()
    }
  }
}
