import type { HttpFunctionOptions, HttpHandler, HttpRequest, HttpResponseInit } from '@azure/functions'
import { ADMIN_ORIGIN } from '../admin/adminOrigin.js'
import { clientNetwork } from './clientNetwork.js'
import { allowedOrigin, HttpError, response } from './http.js'
import { HTTP_STATUS } from './httpStatus.js'
import { RequestBudget } from './requestBudget.js'
import { policies, trafficFor, type Traffic } from './requestPolicy.js'

const BUSY_RETRY_SECONDS = 1
const BUSY_MESSAGE = 'Too many requests. Retry later.'
const networks = new RequestBudget()
const players = new RequestBudget()
const active = new Map<Traffic, number>()

// Bind the registration policy to this invocation, including concurrent requests.
// Charge only a server-resolved identity, never a bearer token or installation hint.
interface RequestScope { traffic: Traffic; retry?: number }
const requests = new WeakMap<HttpRequest, RequestScope>()

export function requirePlayerCapacity(request: HttpRequest, userId: string): void {
  const scope = requests.get(request)
  if (!scope) return
  const { traffic } = scope
  const policy = policies[traffic]
  if (!('player' in policy)) return
  scope.retry ??= players.retrySeconds(traffic, userId, policy.player, performance.now())
  if (scope.retry) throw new HttpError(HTTP_STATUS.tooManyRequests, BUSY_MESSAGE)
}

function retryOrigin(request: HttpRequest, traffic: Traffic, route: string): string | undefined {
  if (traffic === 'artwork') return '*'
  if (traffic === 'provider') return undefined
  const origin = request.headers.get('origin')
  if (traffic === 'admin') return origin === ADMIN_ORIGIN ? origin : undefined
  if (route === '/api/trackforge/account-deletion' && origin && origin === process.env.TRACKFORGE_ACCOUNT_DELETION_WEB_ORIGIN) return origin
  return allowedOrigin(request)
}

function throttled(request: HttpRequest, traffic: Traffic, route: string, seconds: number): HttpResponseInit {
  let origin: string | undefined
  try { origin = retryOrigin(request, traffic, route) }
  catch (error) {
    if (error instanceof HttpError) return response(error.status, { error: error.message })
    throw error
  }
  const reason = traffic === 'proof' ? { reason: 'verification-busy' } : {}
  const reply = response(HTTP_STATUS.tooManyRequests, { error: BUSY_MESSAGE, ...reason }, origin)
  return { ...reply, headers: { ...reply.headers, 'Retry-After': String(seconds), 'Access-Control-Expose-Headers': 'Retry-After' } }
}

export function admittedHandler(route: string, options: HttpFunctionOptions): HttpHandler {
  if (options.authLevel && options.authLevel !== 'anonymous') return options.handler
  return async (request, context) => {
    if (request.method === 'OPTIONS') return options.handler(request, context)
    const traffic = trafficFor(route, request.method)
    const policy = policies[traffic]
    const count = active.get(traffic) ?? 0
    if (count >= policy.concurrent) return throttled(request, traffic, route, BUSY_RETRY_SECONDS)
    const retry = networks.retrySeconds(traffic, clientNetwork(request.headers), policy.network, performance.now())
    if (retry) return throttled(request, traffic, route, retry)
    const scope: RequestScope = { traffic }
    requests.set(request, scope)
    active.set(traffic, count + 1)
    try {
      const result = await options.handler(request, context)
      if (scope.retry && result.status === HTTP_STATUS.tooManyRequests) return throttled(request, traffic, route, scope.retry)
      return result
    } finally {
      requests.delete(request)
      active.set(traffic, (active.get(traffic) ?? 1) - 1)
    }
  }
}
