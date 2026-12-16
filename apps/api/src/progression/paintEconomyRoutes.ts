import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { logBackendException } from '../infrastructure/backendException.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { type HttpRequest, type InvocationContext } from '@azure/functions'
import { getConfig } from '../infrastructure/config.js'
import { HttpError, response } from '../http/http.js'
import { inspectPaintWallet, paintEconomyPage } from './repository.js'

const DAY_MS = 86_400_000

/** Function-key-only operator diagnostics; never registered as player APIs. */
export async function paintWalletAuditHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound, { error: 'Not found.' })
  try {
    const userId = request.query.get('userId')
    if (!userId || !/^[A-Za-z0-9_-]{1,128}$/.test(userId)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid player subject.')
    const audit = await inspectPaintWallet(getConfig(), userId)
    return audit ? response(HTTP_STATUS.ok, audit) : response(HTTP_STATUS.notFound, { error: 'No migrated paint wallet.' })
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    logBackendException(context, 'Paint wallet audit failed', error)
    return response(HTTP_STATUS.internalServerError, { error: 'Paint wallet audit unavailable.' })
  }
}

export async function paintEconomyHandler(request: HttpRequest, context: InvocationContext) {
  if (process.env.TRACKFORGE_ENABLED !== 'true') return response(HTTP_STATUS.notFound, { error: 'Not found.' })
  try {
    const fromRaw = request.query.get('from')
    const toRaw = request.query.get('to')
    const from = Number(fromRaw)
    const to = Number(toRaw)
    const cursor = request.query.get('cursor') ?? undefined
    if (!fromRaw || !toRaw || !/^[0-9]+$/.test(fromRaw) || !/^[0-9]+$/.test(toRaw) ||
        !Number.isSafeInteger(from) || !Number.isSafeInteger(to) || from < 0 ||
        to <= from || to > Date.now() || to - from > 31 * DAY_MS || (cursor !== undefined && (!cursor || cursor.length > 16384))) {
      throw new HttpError(HTTP_STATUS.badRequest, 'Provide a valid UTC millisecond interval of at most 31 days.')
    }
    return response(HTTP_STATUS.ok, { from, to, ...(await paintEconomyPage(getConfig(), from, to, cursor)) })
  } catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    logBackendException(context, 'Paint economy analytics failed', error)
    return response(HTTP_STATUS.internalServerError, { error: 'Paint economy analytics unavailable.' })
  }
}

export function registerPaintEconomyRoutes(): void {
  registerHttp('trackForgePaintWalletAudit', {
    methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/paint-wallet', handler: paintWalletAuditHandler,
  })
  registerHttp('trackForgePaintEconomy', {
    methods: ['GET'], authLevel: 'function', route: 'trackforge/diagnostics/paint-economy', handler: paintEconomyHandler,
  })
}
