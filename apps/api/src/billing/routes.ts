import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registeredGameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { InvalidPlayPurchase } from './play.js'
import { catalog, checkout, submitPlay, webhook } from './service.js'
import { InvalidStripeEvent } from './stripe.js'

const routes = ['catalog', 'checkout', 'play', 'webhook'] as const
type Route = typeof routes[number]
const MAX_WEBHOOK_LENGTH = 262_144
const MAX_REQUEST_LENGTH = 4096

async function handle(route: Route, request: HttpRequest) {
  const config = getConfig()
  if (route === 'webhook') {
    const raw = await request.text()
    if (raw.length > MAX_WEBHOOK_LENGTH) throw new InvalidStripeEvent('Oversized webhook.')
    await webhook(config, raw, request.headers.get('stripe-signature') ?? '')
    return { received: true }
  }
  const userId = await registeredGameUser(request, config.googleClientId)
  if (route === 'catalog') return catalog(config, userId, request.query.get('provider'))
  const body = await readBody(request, MAX_REQUEST_LENGTH)
  return route === 'checkout' ? checkout(config, userId, body) : submitPlay(config, userId, body)
}

function billingHandler(route: Route) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      if (route !== 'webhook') origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
      return response(HTTP_STATUS.ok, await handle(route, request), origin)
    } catch (error) {
      if (error instanceof InvalidStripeEvent || error instanceof InvalidPlayPurchase)
        return response(HTTP_STATUS.badRequest, { error: 'Invalid payment.' }, origin)
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Billing request failed', { route, invocationId: context.invocationId })
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Could not confirm payment.' }, origin)
    }
  }
}

for (const route of routes) {
  registerHttp(`trackForgeBilling_${route}`, {
    methods: route === 'webhook' ? ['POST'] : [route === 'catalog' ? 'GET' : 'POST', 'OPTIONS'],
    route: `trackforge/billing/${route}`, authLevel: 'anonymous', handler: billingHandler(route),
  })
}
