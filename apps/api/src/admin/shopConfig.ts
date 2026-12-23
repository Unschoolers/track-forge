import { CAR_IDS } from '../../../../src/domain/carId.js'
import { sameShopKey } from '../../../../src/domain/progression/shopCatalog.js'
import type { OperationInput } from '@azure/cosmos'
import {
  DEFAULT_SHOP_CONFIG, decodeShopConfig, decodeShopConfigAudit,
  type ShopConfig, type ShopConfigAudit, type ShopConfigWorkspace,
} from '../../../../src/domain/progression/shopOffers.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { requirePartitionSession } from '../infrastructure/partitionSessionFence.js'

const PARTITION = 'admin-shop-config-v1'
const CONFIG_ID = 'published'
const AUDIT_KIND = 'shop-config-audit'
const HISTORY_LIMIT = 20

type Container = ReturnType<typeof cosmosContainer>
interface ConfigDocument {
  id: string
  userId: string
  config: unknown
  _etag: string
}

function completeConfig(value: unknown): ShopConfig | undefined {
  const decoded = decodeShopConfig(value)
  return decoded?.listings.length === DEFAULT_SHOP_CONFIG.listings.length ? decoded : undefined
}

function readPublishedConfig(value: unknown): ShopConfig | undefined {
  const decoded = decodeShopConfig(value)
  if (!decoded) return undefined
  if (decoded.listings.length === DEFAULT_SHOP_CONFIG.listings.length) return decoded
  const legacyPair = decoded.listings.length === CAR_IDS.length * 2 &&
    decoded.listings.every(({ item }) => item === 'metallic' || item === 'neon')
  const preTrails = decoded.listings.length === DEFAULT_SHOP_CONFIG.listings.length - CAR_IDS.length &&
    decoded.listings.every(({ item }) => item !== 'lightTrails')
  if (!legacyPair && !preTrails) return undefined
  // Existing Studio editions keep their terms and revision. Light trails launch
  // published; any older items omitted by the original two-product catalog remain hidden.
  const listings = DEFAULT_SHOP_CONFIG.listings.map(listing =>
    decoded.listings.find(existing => sameShopKey(existing, listing)) ?? { ...listing, published: listing.item === 'lightTrails' })
  return { ...decoded, listings }
}

async function readDocument(container: Container, sessionToken?: string): Promise<{ config: ShopConfig; etag: string } | undefined> {
  const row = await readRow(container, sessionToken)
  if (!row) {
    // An absent config and an absent Cosmos container can both report 404.
    const { resource } = await withCosmosRetry(() => container.read())
    if (!resource) throw new Error('Shop config container unavailable.')
    return undefined
  }
  const config = readPublishedConfig(row.config)
  if (!config || row.id !== CONFIG_ID || row.userId !== PARTITION || typeof row._etag !== 'string' || !row._etag)
    throw new Error('Invalid published shop configuration.')
  return { config, etag: row._etag }
}

async function readRow(container: Container, sessionToken?: string): Promise<ConfigDocument | undefined> {
  try {
    return (await withCosmosRetry(() => container.item(CONFIG_ID, PARTITION).read<ConfigDocument>(sessionToken ? { sessionToken } : {}))).resource
  } catch (error) {
    if (isNotFoundError(error)) return undefined
    throw error
  }
}

/** A different instance may have just published new prices. Observe that partition
 * before validating a debit, without adding a write to every storefront refresh. */
export async function readCheckoutConfig(config: ApiConfig): Promise<ShopConfig> {
  const container = cosmosContainer(config, 'inbox')
  const sessionToken = await requirePartitionSession(container, 'userId', PARTITION)
  return (await readDocument(container, sessionToken))?.config ?? structuredClone(DEFAULT_SHOP_CONFIG)
}

export async function readShopConfig(config: ApiConfig): Promise<ShopConfig> {
  return (await readDocument(cosmosContainer(config, 'inbox')))?.config ?? structuredClone(DEFAULT_SHOP_CONFIG)
}

async function readHistory(container: Container, revision: number): Promise<ShopConfigAudit[]> {
  if (revision === DEFAULT_SHOP_CONFIG.revision) return []
  const { resources } = await withCosmosRetry(() => container.items.query({
    query: 'SELECT TOP @limit c.entry FROM c WHERE c.kind = @kind AND c.revision <= @revision ORDER BY c.revision DESC',
    parameters: [
      { name: '@limit', value: HISTORY_LIMIT },
      { name: '@kind', value: AUDIT_KIND },
      { name: '@revision', value: revision },
    ],
  }, { partitionKey: PARTITION }).fetchAll())
  return resources.map(row => {
    const audit = decodeShopConfigAudit(row.entry)
    if (!audit) throw new Error('Invalid shop config audit record.')
    return audit
  })
}

export async function readShopConfigWorkspace(config: ApiConfig): Promise<ShopConfigWorkspace> {
  const container = cosmosContainer(config, 'inbox')
  const current = (await readDocument(container))?.config ?? structuredClone(DEFAULT_SHOP_CONFIG)
  return { config: current, history: await readHistory(container, current.revision) }
}

function conflict(): never {
  throw new HttpError(HTTP_STATUS.conflict, 'Shop terms changed. Reload the live terms before publishing.')
}

function isWriteConflict(error: unknown): boolean {
  return isConflictError(error) || isPreconditionFailedError(error) || isNotFoundError(error)
}

async function commitConfig(container: Container, entry: ShopConfigAudit, etag?: string): Promise<void> {
  const revision = entry.config.revision
  const resourceBody = JSON.parse(JSON.stringify({ id: CONFIG_ID, userId: PARTITION, ttl: -1, config: entry.config }))
  const operations: OperationInput[] = [
    etag ? { operationType: 'Replace', id: CONFIG_ID, ifMatch: etag, resourceBody } : { operationType: 'Create', resourceBody },
    { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify({
      id: `audit:${revision}`, userId: PARTITION, kind: AUDIT_KIND, ttl: -1, revision, entry,
    })) },
  ]
  try {
    const result = await container.items.batch(operations, PARTITION)
    const statuses = result.result?.map(operation => operation.statusCode) ?? []
    if (statuses.length === operations.length && statuses.every(status => status >= 200 && status < 300)) return
    if (statuses.some(status => isWriteConflict({ statusCode: status }))) return conflict()
    throw new Error(`Shop config transaction failed: ${statuses.join(',')}`)
  } catch (error) {
    if (isWriteConflict(error) || (error instanceof Error && isWriteConflict(error.cause))) return conflict()
    throw error
  }
}

/** Only called after admin route authorization. Publishes terms and audit as one partition transaction. */
export async function publishShopConfig(config: ApiConfig, body: Record<string, unknown>, actor: string, publishedAt = Date.now()): Promise<ShopConfigWorkspace> {
  const { expectedRevision, rate, listings } = body
  const next = typeof expectedRevision === 'number' &&
    completeConfig({ revision: expectedRevision + 1, rate, listings })
  if (!next || !Number.isSafeInteger(expectedRevision) || Number(expectedRevision) < DEFAULT_SHOP_CONFIG.revision ||
    Object.keys(body).length !== 3 || !Object.hasOwn(body, 'expectedRevision') ||
    !Object.hasOwn(body, 'rate') || !Object.hasOwn(body, 'listings'))
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid shop terms. Check the rate, listings, prices and UTC windows.')
  const container = cosmosContainer(config, 'inbox')
  const current = await readDocument(container)
  const previous = current?.config ?? DEFAULT_SHOP_CONFIG
  if (previous.revision !== expectedRevision) return conflict()
  const history = await readHistory(container, previous.revision)
  const audit: ShopConfigAudit = { previous, config: next, actor, publishedAt }
  await commitConfig(container, audit, current?.etag)
  return { config: next, history: [audit, ...history].slice(0, HISTORY_LIMIT) }
}
