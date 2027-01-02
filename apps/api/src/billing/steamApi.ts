// Secure server-only Steamworks transport. Do not expose these operations before
// durable order admission, account binding, receipt delivery and reconciliation.
const PARTNER_API = 'https://partner.steam-api.com'
const IDENTITY = 'wheeligans-billing'
const TIMEOUT_MS = 10_000
const UINT64_MAX = 18_446_744_073_709_551_615n
const UINT32_MAX = 4_294_967_295

export interface SteamApiConfig {
  readonly publisherKey: string
  readonly appId: number
  readonly sandbox: boolean
}

/** Everything except the verified Steam identity must come from server order data. */
export interface SteamOrderBinding {
  readonly orderId: string
  readonly steamId: string
  readonly itemId: number
  readonly currency: string
  readonly amount: number
  readonly description: string
}

export class InvalidSteamPayment extends Error {}
type SteamStatus = 'pending' | 'approved' | 'paid' | 'cancelled' | 'reversed'
export interface SteamTransaction {
  readonly status: SteamStatus
  readonly transactionId: string
  readonly purchasedAt: number
}

function record(value: unknown): Record<string, unknown> {
  if (value === null || typeof value !== 'object' || Array.isArray(value))
    throw new InvalidSteamPayment('Invalid Steam response.')
  return value as Record<string, unknown>
}

function isUint64(value: unknown): value is string {
  return typeof value === 'string' && /^[1-9][0-9]{0,19}$/.test(value) && BigInt(value) <= UINT64_MAX
}

function uint32(value: number): boolean {
  return Number.isInteger(value) && value > 0 && value <= UINT32_MAX
}

function integer(value: unknown): number {
  if (typeof value === 'string' && /^[0-9]+$/.test(value)) value = Number(value)
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0)
    throw new InvalidSteamPayment('Invalid Steam amount or item.')
  return value
}

function validateBinding(order: SteamOrderBinding): void {
  if (!isUint64(order.orderId) || !isUint64(order.steamId) || !uint32(order.itemId) ||
      !/^[A-Z]{3}$/.test(order.currency) || !Number.isSafeInteger(order.amount) || order.amount <= 0 ||
      order.description.length < 1 || order.description.length > 128)
    throw new InvalidSteamPayment('Invalid Steam order binding.')
}

function decodeStatus(value: unknown): SteamStatus {
  switch (value) {
    case 'Init': return 'pending'
    case 'Approved': return 'approved'
    case 'Succeeded': return 'paid'
    case 'Failed': return 'cancelled'
    case 'Refunded':
    case 'PartialRefund':
    case 'Chargedback':
    case 'RefundedSuspectedFraud':
    case 'RefundedFriendlyFraud': return 'reversed'
    default: throw new InvalidSteamPayment('Unknown Steam transaction state.')
  }
}

function verifiedItem(value: unknown, order: SteamOrderBinding, status: SteamStatus): void {
  if (!Array.isArray(value) || value.length !== 1) throw new InvalidSteamPayment('Wrong Steam cart.')
  const item = record(value[0])
  if (integer(item.itemid) !== order.itemId || integer(item.qty) !== 1 ||
      integer(item.amount) + integer(item.vat) !== order.amount)
    throw new InvalidSteamPayment('Steam item or amount mismatch.')
  if (status === 'paid' && item.itemstatus !== 'Succeeded') throw new InvalidSteamPayment('Steam item not settled.')
}

export function decodeSteamTransaction(value: unknown, order: SteamOrderBinding): SteamTransaction {
  const params = record(value)
  if (params.orderid !== order.orderId || params.steamid !== order.steamId ||
    params.currency !== order.currency || !isUint64(params.transid)) throw new InvalidSteamPayment('Steam order identity mismatch.')
  const status = decodeStatus(params.status)
  verifiedItem(params.items, order, status)
  const purchasedAt = typeof params.time === 'string' ? Date.parse(params.time) : NaN
  if (!Number.isFinite(purchasedAt)) throw new InvalidSteamPayment('Invalid Steam transaction time.')
  return { status, transactionId: params.transid, purchasedAt }
}

type Method = 'GET' | 'POST'
type Operation = 'GetUserInfo/v2' | 'InitTxn/v3' | 'QueryTxn/v3' | 'FinalizeTxn/v2'

export class SteamApi {
  constructor(private readonly config: SteamApiConfig) {
    if (!uint32(config.appId) || !config.publisherKey.trim()) throw new Error('Steam API is not configured.')
  }

  private async request(path: string, method: Method, fields: Record<string, string>): Promise<Record<string, unknown>> {
    const url = new URL(`${PARTNER_API}/${path}/`)
    const body = new URLSearchParams({ ...fields, appid: String(this.config.appId) })
    if (method === 'GET') url.search = body.toString()
    let response: Response
    try {
      response = await fetch(url, { method, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS),
        headers: { 'x-webapi-key': this.config.publisherKey }, ...(method === 'POST' ? { body } : {}) })
    } catch {
      // Never propagate fetch URLs (which may contain an auth ticket) or response bodies.
      throw new Error('Steam API connection failed.')
    }
    if (!response.ok) throw new Error(`Steam API request failed (${response.status}).`)
    let payload: unknown
    try { payload = await response.json() } catch { throw new Error('Invalid Steam API response.') }
    return record(record(payload).response)
  }

  private async microtransaction(operation: Operation, method: Method, fields: Record<string, string>) {
    const endpoint = this.config.sandbox ? 'ISteamMicroTxnSandbox' : 'ISteamMicroTxn'
    const response = await this.request(`${endpoint}/${operation}`, method, fields)
    if (response.result !== 'OK') throw new Error('Steam microtransaction request refused.')
    return record(response.params)
  }

  async authenticate(ticket: string): Promise<string> {
    if (!/^(?:[0-9a-f]{2}){1,2560}$/i.test(ticket)) throw new InvalidSteamPayment('Invalid Steam ticket.')
    const response = await this.request('ISteamUserAuth/AuthenticateUserTicket/v1', 'GET', { ticket, identity: IDENTITY })
    const params = record(response.params)
    if (params.result !== 'OK' || !isUint64(params.steamid)) throw new InvalidSteamPayment('Steam ticket rejected.')
    return params.steamid
  }

  async currency(steamId: string): Promise<string> {
    if (!isUint64(steamId)) throw new InvalidSteamPayment('Invalid Steam identity.')
    const params = await this.microtransaction('GetUserInfo/v2', 'GET', { steamid: steamId })
    if (params.status === 'Locked from purchasing' || typeof params.currency !== 'string' || !/^[A-Z]{3}$/.test(params.currency))
      throw new InvalidSteamPayment('Steam Wallet is unavailable.')
    return params.currency
  }

  async initialize(order: SteamOrderBinding): Promise<string> {
    validateBinding(order)
    const params = await this.microtransaction('InitTxn/v3', 'POST', {
      orderid: order.orderId, steamid: order.steamId, itemcount: '1', language: 'en',
      currency: order.currency, usersession: 'client', 'itemid[0]': String(order.itemId),
      'qty[0]': '1', 'amount[0]': String(order.amount), 'description[0]': order.description,
    })
    if (params.orderid !== order.orderId || !isUint64(params.transid)) throw new InvalidSteamPayment('Steam order identity mismatch.')
    return params.transid
  }

  async query(order: SteamOrderBinding): Promise<SteamTransaction> {
    validateBinding(order)
    const params = await this.microtransaction('QueryTxn/v3', 'GET', { orderid: order.orderId })
    return decodeSteamTransaction(params, order)
  }

  /** Call only after receiving the authorization callback and persisting the order.
   * Query before and after finalization; an approved or unknown transaction grants nothing.
   * A timed-out FinalizeTxn must be recovered by querying the same durable order.
   */
  async finalizeAuthorized(order: SteamOrderBinding): Promise<SteamTransaction> {
    const current = await this.query(order)
    if (current.status !== 'approved') return current
    const params = await this.microtransaction('FinalizeTxn/v2', 'POST', { orderid: order.orderId })
    if (params.orderid !== order.orderId || params.transid !== current.transactionId)
      throw new InvalidSteamPayment('Steam settlement identity mismatch.')
    const settled = await this.query(order)
    if (settled.transactionId !== current.transactionId) throw new InvalidSteamPayment('Steam settlement identity mismatch.')
    return settled
  }
}
