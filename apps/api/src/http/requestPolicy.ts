import type { Rate } from './requestBudget.js'

interface Policy {
  readonly network: Rate
  readonly player?: Rate
  readonly concurrent: number
}

// Network limits cover multiple players behind one carrier or household.
// Separate budgets keep sync, artwork and browsing out of the gameplay budget.
export const policies = {
  game:       { network: { perMinute: 3000, burst: 600 }, player: { perMinute: 300, burst: 120 }, concurrent: 128 },
  signIn:     { network: { perMinute: 120, burst: 60 }, concurrent: 32 },
  session:    { network: { perMinute: 600, burst: 240 }, concurrent: 64 },
  sync:       { network: { perMinute: 12000, burst: 1200 }, player: { perMinute: 3000, burst: 300 }, concurrent: 64 },
  syncWrite:  { network: { perMinute: 6000, burst: 600 }, player: { perMinute: 1500, burst: 180 }, concurrent: 16 },
  backup:     { network: { perMinute: 600, burst: 120 }, player: { perMinute: 30, burst: 30 }, concurrent: 16 },
  browse:     { network: { perMinute: 1200, burst: 240 }, player: { perMinute: 60, burst: 60 }, concurrent: 48 },
  publish:    { network: { perMinute: 120, burst: 30 }, player: { perMinute: 5, burst: 5 }, concurrent: 8 },
  proof:      { network: { perMinute: 240, burst: 60 }, player: { perMinute: 10, burst: 10 }, concurrent: 8 },
  arcade:     { network: { perMinute: 300, burst: 60 }, player: { perMinute: 60, burst: 20 }, concurrent: 8 },
  drift:      { network: { perMinute: 300, burst: 60 }, player: { perMinute: 60, burst: 30 }, concurrent: 8 },
  cup:        { network: { perMinute: 1200, burst: 240 }, player: { perMinute: 300, burst: 120 }, concurrent: 64 },
  artwork:    { network: { perMinute: 6000, burst: 1200 }, concurrent: 96 },
  admin:      { network: { perMinute: 1200, burst: 240 }, concurrent: 48 },
  provider:   { network: { perMinute: 3000, burst: 600 }, concurrent: 64 },
} satisfies Record<string, Policy>

export type Traffic = keyof typeof policies

const getRoutes = new Map<string, Traffic>([
  ['tracks/public', 'browse'], ['records/leaderboard', 'browse'], ['cup-leaderboard', 'browse'],
  ['season-championship', 'browse'], ['arcade', 'browse'],
])
const postRoutes = new Map<string, Traffic>([
  ['auth/refresh', 'session'], ['auth/logout', 'session'], ['tracks/backup', 'backup'], ['tracks/public', 'publish'],
  ['ranked/sessions/{id}/proof', 'proof'], ['ghost-verification/sessions/{id}/proof', 'proof'],
  ['driver-drift-start', 'drift'], ['driver-drift-finish', 'drift'], ['arcade', 'arcade'],
  ['weekly-cup/attempt', 'cup'], ['billing/webhook', 'provider'], ['billing/notifications/play', 'provider'],
])

/** Only registered Azure templates participate. Never use a request URL, id or query string. */
export function trafficFor(template: string, method: string): Traffic {
  const path = template.replace(/^\/api\/trackforge\//, '')
  if (path.startsWith('admin/')) return 'admin'
  if (path === 'personal-sync') return method === 'POST' ? 'syncWrite' : 'sync'
  if (/^(racer-art|racer-rig|card-background|cup-racer-art|vehicle-art)(\/|$)/.test(path)) return 'artwork'
  if (method === 'GET') return getRoutes.get(path) ?? 'game'
  if (method === 'POST') return postRoutes.get(path) ?? (isSignIn(path) ? 'signIn' : 'game')
  return 'game'
}

function isSignIn(path: string): boolean {
  return path.startsWith('auth/') || path.startsWith('session/guest')
}
