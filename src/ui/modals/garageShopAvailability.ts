import type { ReadShopTrialConfig, ShopTrialConfig } from '@/application/race/shopTrialConfig'
import { SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { DEFAULT_SHOP_CONFIG, nextShopTransition, resolveOffer } from '@/domain/progression/shopOffers'
import type { CarId } from '@/domain/model'

const MAX_DELAY = 2_147_483_647

/** Own the active listing and refresh around publication windows while the preview is open. */
export class GarageShopAvailability {
  private config: ShopTrialConfig
  private refresh: AbortController | undefined
  private timer: ReturnType<typeof setTimeout> | undefined
  private loading = false
  private revision = 0

  constructor(private readonly read: ReadShopTrialConfig = () => DEFAULT_SHOP_CONFIG) {}

  open(update: () => void): void {
    this.close()
    const scope = new AbortController()
    this.refresh = scope
    const reload = () => this.load(scope.signal, update)
    window.addEventListener('online', reload, { signal: scope.signal })
    window.addEventListener('offline', reload, { signal: scope.signal })
    reload()
  }

  close(): void {
    this.refresh?.abort()
    this.refresh = undefined
    clearTimeout(this.timer)
  }

  items(car: CarId) {
    const { config } = this
    const now = Date.now()
    return config ? SHOP_PREVIEW_ITEMS.filter(item => resolveOffer(config, { car, item }, now)) : []
  }

  status(): string | undefined {
    if (this.loading) return 'Checking Shop preview availability…'
    return this.config ? undefined : 'Shop previews are currently unavailable.'
  }

  private load(signal: AbortSignal, update: () => void): void {
    clearTimeout(this.timer)
    const revision = ++this.revision
    const config = this.read()
    if (!config || !('then' in config)) {
      this.publish(config, signal, update)
      return
    }
    this.config = undefined
    this.loading = true
    update()
    const accept = (terms: ShopTrialConfig) => {
      if (revision === this.revision) this.publish(terms, signal, update)
    }
    void config.then(accept, () => accept(undefined))
  }

  private publish(config: ShopTrialConfig, signal: AbortSignal, update: () => void): void {
    if (signal.aborted) return
    this.config = config
    this.loading = false
    update()
    const now = Date.now()
    const transition = config && nextShopTransition(config, now)
    if (transition !== undefined) this.timer = setTimeout(() => this.load(signal, update), Math.min(MAX_DELAY, transition - now))
  }
}
