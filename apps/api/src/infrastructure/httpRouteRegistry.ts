// Registration-time metadata only. Never derive a route identity from a request.
const ROUTE_TEMPLATE = /^[a-z0-9_-]+(?:\/(?:[a-z0-9_-]+|\{[a-z0-9_]+\}))*$/
const MAX_ROUTE_CHARS = 160
const routes = new Set<string>()

export function canonicalHttpRoute(name: string, route?: string): string {
  const template = (route ?? name).toLowerCase()
  if (template.length > MAX_ROUTE_CHARS || !ROUTE_TEMPLATE.test(template)) {
    throw new Error('Unsupported monitored HTTP route template.')
  }
  return `/api/${template.replace(/\{[a-z0-9_]+\}/g, '{id}')}`
}

export function recordHttpRoute(name: string, route?: string): string {
  const template = canonicalHttpRoute(name, route)
  routes.add(template)
  return template
}

export function registeredHttpRoutes(): readonly string[] {
  return [...routes].sort()
}

const timers = new Set<string>()
export function recordTimer(name: string): void {
  if (!/^[a-zA-Z0-9_-]{1,100}$/.test(name)) throw new Error('Unsupported monitored timer name.')
  timers.add(name)
}

export function registeredTimerNames(): readonly string[] { return [...timers].sort() }
