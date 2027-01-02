import { AsyncLocalStorage } from 'node:async_hooks'
import type { Plugin, PluginConfig } from '@azure/cosmos'
import type { InvocationContext } from '@azure/functions'
import { HTTP_STATUS } from '../http/httpStatus.js'

interface Usage {
  seen: WeakSet<object>
  requests: number
  sdkRetries: number
  applicationRetries: number
  throttles: number
  requestCharge: number
  missingCharges: number
}

const current = new AsyncLocalStorage<Usage>()
const chargeHeader = 'x-ms-request-charge'

function recordCharge(usage: Usage, headers: unknown) {
  const value = headers && typeof headers === 'object' && chargeHeader in headers ? headers[chargeHeader] : undefined
  const charge = typeof value === 'string' && value.trim() ? Number(value) : value
  if (typeof charge !== 'number' || !Number.isFinite(charge) || charge < 0) return
  usage.requestCharge += charge
  usage.missingCharges--
}

/** The pinned SDK reuses the request context when retrying a network attempt.
 * Only the charge and throttle status leave this hook, never request or response content. */
const measureRequest: Plugin<unknown> = async (request, _diagnostics, next) => {
  const usage = current.getStore()
  if (!usage) return next(request)
  usage.requests++
  // A sibling may fail and end the invocation before this attempt returns.
  usage.missingCharges++
  if (usage.seen.has(request)) usage.sdkRetries++
  else usage.seen.add(request)
  try {
    const response = await next(request)
    recordCharge(usage, response.headers)
    return response
  } catch (error) {
    const failure = error && typeof error === 'object' ? error : {}
    if ('code' in failure && failure.code === HTTP_STATUS.tooManyRequests) usage.throttles++
    recordCharge(usage, 'headers' in failure ? failure.headers : undefined)
    throw error
  }
}

export const cosmosMetricsPlugins: PluginConfig[] = [{ on: 'request', plugin: measureRequest }]

export function recordCosmosRetry(): void {
  const usage = current.getStore()
  if (usage) usage.applicationRetries++
}

/** One aggregate per DB-using invocation. Only pass registered route templates or timer names. */
export async function measureCosmos<T>(operation: string, context: Pick<InvocationContext, 'log'>, work: () => T | Promise<T>): Promise<T> {
  const usage: Usage = { seen: new WeakSet(), requests: 0, sdkRetries: 0, applicationRetries: 0, throttles: 0, requestCharge: 0, missingCharges: 0 }
  const start = performance.now()
  try {
    return await current.run(usage, work)
  } finally {
    if (usage.requests) {
      const { requests, sdkRetries, applicationRetries, throttles, requestCharge, missingCharges } = usage
      const durationMs = Math.round(performance.now() - start)
      try {
        context.log(`TF_COSMOS_V1 ${JSON.stringify({ operation, durationMs, requests, sdkRetries, applicationRetries, throttles, requestCharge, missingCharges })}`)
      } catch {
        console.warn('Could not log Cosmos invocation metrics.')
      }
    }
  }
}
