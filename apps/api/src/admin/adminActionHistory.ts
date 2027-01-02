import { createHash } from 'node:crypto'
import type { InvocationContext } from '@azure/functions'
import {
  ADMIN_ACTIONS, isAdminAction, isAdminActionItem, type AdminAction, type AdminActionCategory, type AdminActionPage,
} from '../../../../src/domain/admin/actionHistory.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import { getConfig } from '../infrastructure/config.js'
import { isConflictError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PARTITION = 'admin-action-history-v1'
const RETENTION_DAYS = 90
const DAY_MS = 86_400_000
const MS_PER_SECOND = 1_000
const RETENTION_MS = RETENTION_DAYS * DAY_MS
const HISTORY_PAGE_SIZE = 25
const MAX_QUERY_PAGES = 12
const TIME_DIGITS = 16
const CURSOR_PATTERN = /^\d{16}:[a-f0-9]{64}$/
const container = () => cosmosContainer(getConfig(), 'inbox')

export function isAdminActionCursor(cursor: unknown): cursor is string {
  return typeof cursor === 'string' && CURSOR_PATTERN.test(cursor)
}

/** Invoke only after a successful owner mutation. Use its stable committed operation identity. */
export async function recordAdminAction(context: InvocationContext, action: AdminAction,
  operation: readonly (string | number)[], occurredAt = Date.now()): Promise<void> {
  try {
    const ttl = Math.ceil((occurredAt + RETENTION_MS - Date.now()) / MS_PER_SECOND)
    if (ttl <= 0) return
    if (!isAdminAction(action) || !isAdminActionItem({ at: occurredAt, action }) || !operation.length)
      throw new Error('Invalid owner history event.')
    const id = createHash('sha256').update(JSON.stringify([PARTITION, action, ...operation])).digest('hex')
    const sortKey = `${String(occurredAt).padStart(TIME_DIGITS, '0')}:${id}`
    await withCosmosRetry(() => container().items.create({ id, userId: PARTITION, action, at: occurredAt, sortKey, ttl }))
  } catch (error) {
    if (!isConflictError(error)) logBackendException(context, 'Admin action history write failed', error, action)
  }
}

function matchingActions(category: AdminActionCategory | undefined, search: string): AdminAction[] {
  const words = search.toLowerCase().split(/\s+/).filter(Boolean)
  return Object.keys(ADMIN_ACTIONS).filter(isAdminAction).filter(action => {
    const labels = ADMIN_ACTIONS[action]
    const text = labels.join(' ').toLowerCase()
    return (!category || labels[0] === category) && words.every(word => text.includes(word))
  })
}

interface HistoryRow { at: number; sortKey: string; action: AdminAction }
interface HistoryFilter { category?: AdminActionCategory; search: string; cursor?: string }

function historyIterator(actions: readonly AdminAction[], cursor: string | undefined) {
  return container().items.query<HistoryRow>({
    query: `SELECT TOP ${HISTORY_PAGE_SIZE + 1} c.at,c.sortKey,c.action FROM c WHERE ARRAY_CONTAINS(@actions, c.action)
      AND c.at > @cutoff ${cursor ? 'AND c.sortKey < @cursor' : ''} ORDER BY c.sortKey DESC`,
    parameters: [
      { name: '@actions', value: actions }, { name: '@cutoff', value: Date.now() - RETENTION_MS },
      ...(cursor ? [{ name: '@cursor', value: cursor }] : []),
    ],
  }, { partitionKey: PARTITION, maxItemCount: HISTORY_PAGE_SIZE + 1 })
}

export async function readAdminActions({ category, search, cursor }: HistoryFilter): Promise<AdminActionPage> {
  const actions = matchingActions(category, search)
  if (!actions.length) return { items: [] }
  const iterator = historyIterator(actions, cursor)
  const rows: HistoryRow[] = []
  for (let pageCount = 0; iterator.hasMoreResults(); pageCount++) {
    if (pageCount === MAX_QUERY_PAGES) throw new Error('Owner history query did not complete.')
    const page = await withCosmosRetry(() => iterator.fetchNext())
    rows.push(...page.resources ?? [])
  }
  const page = rows.slice(0, HISTORY_PAGE_SIZE)
  if (page.some(row => !isAdminActionItem(row) || !isAdminActionCursor(row.sortKey))) throw new Error('Invalid stored owner history event.')
  const last = rows.length > HISTORY_PAGE_SIZE ? page.at(-1)?.sortKey : undefined
  return { items: page.map(({ at, action }) => ({ at, action })), ...(last ? { cursor: last } : {}) }
}
