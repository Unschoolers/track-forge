import type { HttpRequest, InvocationContext } from '@azure/functions'
import { registeredGameUser } from '../auth/auth.js'
import { allowedOrigin, HttpError, readBody, response } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { getConfig } from '../infrastructure/config.js'
import { registerHttp } from '../infrastructure/monitoredFunctions.js'
import { billingPlayerAllowed } from './access.js'
import { billingMode } from './environment.js'
import { InvalidPlayPurchase } from './play.js'
import { InvalidPlayNotification } from './playNotifications.js'
import { cancelPlay, catalog, checkout, playNotification, reservePlay, submitPlay, webhook } from './service.js'
import { InvalidStripeEvent } from './stripe.js'

const actions = { checkout, play: submitPlay, reserve: reservePlay, cancel: cancelPlay }
const routes = ['catalog', 'checkout', 'play', 'reserve', 'cancel', 'webhook', 'notifications/play'] as const
type Route = typeof routes[number]
const MAX_WEBHOOK_LENGTH = 262_144
const MAX_REQUEST_LENGTH = 4096
const MAX_PLAY_LENGTH = 16_384

function providerRoute(route: Route): route is 'webhook' | 'notifications/play' {
  return route === 'webhook' || route === 'notifications/play'
}

async function handle(route: Route, request: HttpRequest) {
  const config = getConfig()
  if (!billingMode(config)) throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
  if (providerRoute(route)) {
    const raw = await request.text()
    if (raw.length > MAX_WEBHOOK_LENGTH) throw new HttpError(HTTP_STATUS.contentTooLarge, 'Notification too large.')
    if (route === 'webhook') await webhook(config, raw, request.headers.get('stripe-signature') ?? '')
    else await playNotification(config, raw, request.headers.get('authorization') ?? '')
    return { received: true }
  }
  const userId = await registeredGameUser(request, config.googleClientId)
  if (!await billingPlayerAllowed(config, userId)) {
    if (route === 'catalog') return { offers: [] }
    throw new HttpError(HTTP_STATUS.forbidden, 'Purchases are available to the owner only.')
  }
  if (route === 'catalog') return catalog(config, userId, request.query.get('provider'))
  return actions[route](config, userId, await readBody(request, route === 'play' ? MAX_PLAY_LENGTH : MAX_REQUEST_LENGTH))
}

function billingHandler(route: Route) {
  return async (request: HttpRequest, context: InvocationContext) => {
    let origin: string | undefined
    try {
      if (!providerRoute(route)) origin = allowedOrigin(request)
      if (request.method === 'OPTIONS') return response(HTTP_STATUS.noContent, undefined, origin)
      if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.serviceUnavailable, 'Purchases unavailable.')
      return response(HTTP_STATUS.ok, await handle(route, request), origin)
    } catch (error) {
      if (error instanceof InvalidPlayNotification) return response(HTTP_STATUS.badRequest, { error: 'Invalid notification.' })
      if (error instanceof InvalidStripeEvent || error instanceof InvalidPlayPurchase)
        return response(HTTP_STATUS.badRequest, { error: 'Invalid payment.' }, origin)
      if (error instanceof HttpError) return response(error.status, { error: error.message }, origin)
      context.error('Billing request failed', { route, invocationId: context.invocationId })
      return response(HTTP_STATUS.serviceUnavailable, { error: 'Could not confirm payment.' }, origin)
    }
  }
}

for (const route of routes) {
  registerHttp(`trackForgeBilling_${route.replace('/', '_')}`, {
    methods: providerRoute(route) ? ['POST'] : [route === 'catalog' ? 'GET' : 'POST', 'OPTIONS'],
    route: `trackforge/billing/${route}`, authLevel: 'anonymous', handler: billingHandler(route),
  })
}
