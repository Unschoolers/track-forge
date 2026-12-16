import { app, type HttpFunctionOptions, type TimerFunctionOptions } from '@azure/functions'
import { logBackendException } from './backendException.js'
import { recordHttpRoute, recordTimer } from './httpRouteRegistry.js'

// All registered functions pass through this boundary. Errors that escape a
// handler are logged safely, then rethrown unchanged for Azure's normal policy.
// Returned HTTP errors are counted by request telemetry; do not invent stacks.
export function registerHttp(name: string, options: HttpFunctionOptions): void {
  recordHttpRoute(name, options.route)
  app.http(name, { ...options, handler: async (request, context) => {
    try { return await options.handler(request, context) }
    catch (error) {
      logBackendException(context, 'Unhandled Azure HTTP function exception', error, name)
      throw error
    }
  } })
}

export function registerTimer(name: string, options: TimerFunctionOptions): void {
  recordTimer(name)
  app.timer(name, { ...options, handler: async (timer, context) => {
    try { return await options.handler(timer, context) }
    catch (error) {
      logBackendException(context, 'Unhandled Azure timer function exception', error, name)
      throw error
    }
  } })
}
