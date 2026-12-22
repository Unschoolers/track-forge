import type { KeyValueStore } from '@/application/ports/storage'
import { CAR_IDS } from '@/domain/carId'
import { isShopKey, SHOP_PREVIEW_ITEMS } from '@/domain/progression/shopCatalog'
import { decodeShopCommand, decodeShopReceipt, sameShopCommand, type ShopCommand, type ShopReceipt } from '@/domain/progression/shopCommand'
import { isShopAmount, type ShopConfig, type ShopListing } from '@/domain/progression/shopOffers'
import { AccountSyncFlight, type AccountSyncScope } from './accountSyncFlight'
import type { CloudAccountRequest } from './cloudAccountAccess'
import { CloudHttpError } from './cloudHttp'

export interface ShopClient {
  getConfig(): Promise<ShopConfig>
  submit(command: ShopCommand): Promise<ShopReceipt>
  recover(): Promise<ShopReceipt | null>
}

export class ShopConflict extends Error {}

function isPublicListing(value: unknown): value is ShopListing {
  if (!value || typeof value !== 'object' || !('car' in value && 'item' in value && 'price' in value && 'published' in value)) return false
  return value.published === true && isShopKey({ car: value.car, item: value.item }) && isShopAmount(value.price)
}

function readConfig(raw: unknown): ShopConfig {
  if (!raw || typeof raw !== 'object' || !('config' in raw)) throw new Error('Invalid shop configuration.')
  const config = raw.config
  if (!config || typeof config !== 'object' || !('revision' in config && 'rate' in config && 'listings' in config))
    throw new Error('Invalid shop configuration.')
  const { revision, rate, listings } = config
  if (!isShopAmount(revision) || !isShopAmount(rate) || !Array.isArray(listings) ||
      listings.length > CAR_IDS.length * SHOP_PREVIEW_ITEMS.length || !listings.every(isPublicListing))
    throw new Error('Invalid shop configuration.')
  if (new Set(listings.map(({ car, item }) => `${car}/${item}`)).size !== listings.length) throw new Error('Duplicate shop listing.')
  return { revision, rate, listings }
}

async function readReceipt(response: Response, command: ShopCommand, allowMissing: boolean): Promise<ShopReceipt | null> {
  const raw: unknown = await response.json()
  if (!raw || typeof raw !== 'object' || !('receipt' in raw)) throw new Error('Invalid shop operation receipt.')
  if (raw.receipt === null && allowMissing) return null
  const receipt = decodeShopReceipt(raw.receipt)
  if (!receipt || !sameShopCommand(command, receipt.command)) throw new Error('Shop operation receipt did not match the confirmed request.')
  return receipt
}

function pendingKey(owner: string): string { return `trackforge-shop-operation-v1:${owner}` }

function decodePending(raw: string, owner: string): ShopCommand {
  const entry: unknown = JSON.parse(raw)
  const command = entry && typeof entry === 'object' && 'owner' in entry && entry.owner === owner && 'command' in entry
    ? decodeShopCommand(entry.command) : null
  if (!command) throw new Error('Invalid pending shop operation on this device.')
  return command
}

/** Confirmed commands are persisted before sending and kept while their outcome is uncertain. */
export class CloudShopClient implements ShopClient {
  private readonly flight = new AccountSyncFlight<ShopReceipt>('Another account shop operation is finishing.')

  constructor(private readonly request: CloudAccountRequest, private readonly storage: KeyValueStore,
    private readonly scope: () => AccountSyncScope | undefined) {}

  async getConfig(): Promise<ShopConfig> {
    const scope = this.requireAccount()
    const config = await this.request('shop', { method: 'GET' }, async response => readConfig(await response.json()))
    this.checkAccount(scope)
    return config
  }

  async submit(value: ShopCommand): Promise<ShopReceipt> {
    const scope = this.requireAccount()
    const command = decodeShopCommand(value)
    if (!command) throw new Error('Invalid shop operation.')
    const pending = this.readPending(scope.owner)
    if (pending && !sameShopCommand(pending, command)) throw new Error('A shop operation is pending. Reconnect to recover its receipt first.')
    const confirmed = pending ?? structuredClone(command)
    if (!pending && !this.storage.set(pendingKey(scope.owner), JSON.stringify({ owner: scope.owner, command: confirmed })))
      throw new Error('Could not save the pending shop operation on this device.')
    return this.flight.run(scope, () => this.send(scope, confirmed))
  }

  async recover(): Promise<ShopReceipt | null> {
    const scope = this.requireAccount()
    const pending = this.readPending(scope.owner)
    if (!pending) return null
    return this.flight.run(scope, async () => {
      const receipt = await this.lookup(scope, pending)
      return receipt ? this.accept(scope, receipt) : this.send(scope, pending)
    })
  }

  private requireAccount(): AccountSyncScope {
    const scope = this.scope()
    if (!scope) throw new Error('Connect your live account to use the shop.')
    return scope
  }

  private checkAccount(expected: AccountSyncScope): void {
    const current = this.scope()
    if (current?.owner !== expected.owner || current.epoch !== expected.epoch) throw new Error('Account changed.')
  }

  private readPending(owner: string): ShopCommand | null {
    const key = pendingKey(owner)
    const checked = this.storage.getChecked?.(key)
    if (checked?.ok === false) throw new Error('Could not read the pending shop operation.')
    const raw = checked ? checked.value : this.storage.get(key)
    return raw === null ? null : decodePending(raw, owner)
  }

  private clearPending(scope: AccountSyncScope, command: ShopCommand): void {
    this.checkAccount(scope)
    const pending = this.readPending(scope.owner)
    if (pending && sameShopCommand(pending, command) && !this.storage.remove(pendingKey(scope.owner)))
      throw new Error('Could not clear the pending shop operation on this device.')
  }

  private async lookup(scope: AccountSyncScope, command: ShopCommand): Promise<ShopReceipt | null> {
    this.checkAccount(scope)
    const receipt = await this.request(`shop/operations/${command.operationId}`, { method: 'GET' },
      response => readReceipt(response, command, true))
    this.checkAccount(scope)
    return receipt
  }

  private accept(scope: AccountSyncScope, receipt: ShopReceipt): ShopReceipt {
    this.clearPending(scope, receipt.command)
    return receipt
  }

  private async send(scope: AccountSyncScope, command: ShopCommand): Promise<ShopReceipt> {
    this.checkAccount(scope)
    let receipt: ShopReceipt | null
    try {
      receipt = await this.request('shop/operations', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(command),
      }, response => readReceipt(response, command, false))
    } catch (error) {
      if (!(error instanceof CloudHttpError) || error.category !== 'conflict') throw error
      return this.resolveConflict(scope, command, error)
    }
    if (!receipt) throw new Error('Missing shop receipt.')
    return this.accept(scope, receipt)
  }

  private async resolveConflict(scope: AccountSyncScope, command: ShopCommand, cause: unknown): Promise<ShopReceipt> {
    const receipt = await this.lookup(scope, command)
    if (receipt) return this.accept(scope, receipt)
    this.clearPending(scope, command)
    throw new ShopConflict('Your balance, paint, or shop terms changed. Refresh and confirm again.', { cause })
  }
}
