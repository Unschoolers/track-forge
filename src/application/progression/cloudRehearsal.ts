import { FORGE_PASS } from '@/domain/progression/forgePass'

export interface SeasonRehearsal {
  readonly runId: string
  readonly seasonId: string
  readonly expiresAt: number
}

const RUN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/

export function decodeSeasonRehearsal(value: unknown): SeasonRehearsal | undefined {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return undefined
  const data = value as Record<string, unknown>
  if (typeof data.runId !== 'string' || !RUN_ID.test(data.runId) || data.seasonId !== FORGE_PASS.id ||
      typeof data.expiresAt !== 'number' || !Number.isSafeInteger(data.expiresAt) ||
      data.expiresAt <= 0 || data.expiresAt > FORGE_PASS.startsAt) return undefined
  return { runId: data.runId, seasonId: FORGE_PASS.id, expiresAt: data.expiresAt }
}

const SCOPED_GET = new Set(['inventory', 'driver-receipt', 'paint-history', 'progression-history',
  'events', 'weekly-cup', 'weekly-cup/course', 'vehicle-skins'])
const SCOPED_POST = new Set(['initialize', 'activity', 'claim', 'paint', 'paint-convert', 'outfit', 'avatar',
  'season-background', 'card-reveal', 'driver-claim', 'forge-pass/spin', 'forge-pass/spin-batch', 'driver-start',
  'driver-finish', 'advance', 'close', 'weekly-cup/attempt'])

/** Never send an unrecognized operation to the live API while a rehearsal is selected. */
export function rehearsalPath(scope: SeasonRehearsal, path: string, method: string): string {
  const route = path.split('?')[0] ?? ''
  if (!(method === 'GET' && SCOPED_GET.has(route)) &&
      !(method === 'POST' && (SCOPED_POST.has(route) || /^events\/[a-zA-Z0-9_-]+\/claim$/.test(route)))) {
    throw new Error('This action is unavailable during a season rehearsal.')
  }
  return `rehearsal/${scope.runId}/${path}`
}
