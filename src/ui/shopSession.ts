import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { ShopConflict } from '@/application/progression/shopClient'
import type { CarId } from '@/domain/carId'
import { newQuestLedger } from '@/domain/progression/quests'
import { DEFAULT_SHOP_CONFIG, type ShopConfig } from '@/domain/progression/shopOffers'
import { emptyShopWallet } from '@/domain/progression/shopWallet'
import { equippedVehicleSkin } from '@/domain/progression/vehicleSkins'
import type { ShopStorefrontModel, ShopStorefrontRequest, ShopStorefrontResult } from './modals/shopModal'

const RECONNECT = 'Reconnect and reopen the Shop to check your latest balance.'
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

  constructor(private readonly cloud: CloudProgressPort | undefined, private readonly updated: () => void) {
    this.scope = accountScope(cloud)
  }

  active(): boolean {
    return !this.lifetime.signal.aborted && this.scope === accountScope(this.cloud)
  }

  dispose(): void { this.lifetime.abort() }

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
    const id = ++this.generation
    const { cloud } = this
    if (!this.active() || this.writing) return
    this.message = this.blocker()
    if (!cloud?.shop || this.message) {
      this.updated()
      return
    }
    this.message = 'Checking your inventory…'
    try {
      const receipt = await cloud.shop.recover()
      if (!this.active() || this.generation !== id) return
      if (receipt) await cloud.refresh(this.lifetime.signal, false)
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
    if (this.active() && this.generation === id) this.updated()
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
      if (this.active()) this.updated()
    }
  }
}
