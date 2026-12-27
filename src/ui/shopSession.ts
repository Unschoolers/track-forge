import type { CloudAccount, CloudProgressPort } from '@/application/progression/cloudProgress'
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

function accountModel(account: CloudAccount | undefined): Pick<ShopStorefrontModel, 'guest' | 'ledger' | 'wallet' | 'revision' | 'skinForCar'> {
  const progress = account?.progress
  return {
    guest: account?.accountKind === 'guest',
    ledger: progress?.ledger ?? newQuestLedger(Date.now()),
    wallet: progress?.shop ?? emptyShopWallet(),
    revision: progress?.revision ?? 0,
    skinForCar: selected => equippedVehicleSkin(progress ?? undefined, selected),
  }
}

/** Scope prices, pending purchases and the displayed balance to the account that opened the Shop. */
export class ShopSession {
  private readonly scope: string
  private config: ShopConfig | undefined
  private message: string | undefined
  private loading: string | undefined = 'Loading Shop…'
  private readonly lifetime = new AbortController()
  private writing = false
  private generation = 0
  private refreshTimer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly updated: () => void) {
    this.scope = accountScope(cloud)
    // Only published offers can be previewed before receipt recovery and account refresh.
    this.message = this.blocker()
    if (!this.message) this.config = cloud?.shop?.lastPublishedConfig?.()
    if (this.message) this.loading = undefined
    else if (this.config) this.loading = 'Checking prices and inventory…'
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
    if (!this.active() || !this.config || this.message || this.loading) return
    this.refreshTimer = setTimeout(() => { void this.refreshOffers() }, OFFERS_POLL_MS)
  }

  private async refreshOffers(): Promise<void> {
    const { cloud, generation } = this
    if (!cloud?.shop || document.hidden || !this.canPublishOffers(generation) || this.blocker()) return
    try {
      const config = await cloud.shop.getConfig()
      if (!this.canPublishOffers(generation)) return
      if (config.revision !== this.config?.revision) {
        this.config = config
        this.updated()
      }
    } catch {
      if (!this.canPublishOffers(generation)) return
      this.message = 'Prices could not refresh. Reopen the Shop before spending.'
      this.updated()
    } finally {
      if (generation === this.generation) this.scheduleOfferRefresh()
    }
  }

  private canPublishOffers(generation: number): boolean {
    return this.currentLoad(generation) && !this.writing
  }

  model(car: CarId): ShopStorefrontModel {
    const account = this.active() ? this.cloud?.snapshot() : undefined
    const blocker = this.message ?? this.blocker()
    const config = this.config ?? { ...DEFAULT_SHOP_CONFIG, listings: [] }
    return {
      ...accountModel(account), car, accountScope: this.scope, config,
      loading: blocker ? undefined : this.loading, unavailable: blocker ?? this.loading,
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
    const wasLoading = Boolean(this.loading)
    this.message = this.blocker()
    if (!cloud?.shop || this.message) {
      this.loading = undefined
      this.updated()
      return
    }
    this.loading = this.config ? 'Checking prices and inventory…' : 'Checking your inventory…'
    if (!wasLoading) this.updated()
    try {
      await this.readConfig(cloud, id)
    } catch (error) {
      if (!this.currentLoad(id)) return
      if (error instanceof ShopConflict) await this.requote(cloud)
      else this.message = RECONNECT
    }
    if (this.currentLoad(id)) {
      this.loading = undefined
      this.scheduleOfferRefresh()
      this.updated()
    }
  }

  private currentLoad(id: number): boolean {
    return this.active() && this.generation === id
  }

  private async readConfig(cloud: CloudProgressPort, id: number): Promise<void> {
    const { shop } = cloud
    if (!shop) return
    await shop.recover()
    if (!this.currentLoad(id)) return
    await cloud.refresh(this.lifetime.signal, false)
    if (!this.currentLoad(id)) return
    const config = await shop.getConfig()
    if (!this.currentLoad(id)) return
    this.config = config
    this.message = undefined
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

  private async refreshAfterReceipt(cloud: CloudProgressPort): Promise<void> {
    try {
      await cloud.refresh(this.lifetime.signal, false)
    } catch {
      this.message = 'Saved. Reconnect to refresh your balance before your next action.'
    }
  }

  private submissionBlocked(signal: AbortSignal): boolean {
    return !this.active() || signal.aborted || this.writing || Boolean(this.message || this.loading || this.blocker())
  }

  async submit(request: ShopStorefrontRequest, signal: AbortSignal): Promise<ShopStorefrontResult> {
    const { cloud } = this
    if (!cloud?.shop || this.submissionBlocked(signal))
      return { ok: false, message: this.message ?? this.loading ?? RECONNECT }
    this.writing = true
    this.generation++
    clearTimeout(this.refreshTimer)
    try {
      const receipt = await cloud.shop.submit({ ...request, operationId: crypto.randomUUID() })
      if (!this.active()) return { ok: false, message: RECONNECT }
      await this.refreshAfterReceipt(cloud)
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
