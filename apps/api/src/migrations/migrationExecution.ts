import type { MigrationBatchReport, MigrationPlan } from './migrationContract.js'

const MAX_PHASES = 64
const MAX_DIAGNOSTIC_BYTES = 65_536
const outcomes = new Set(['ready', 'blocked', 'skipped', 'no-change', 'observed'])

export function validateBatchReport(report: MigrationBatchReport): void {
  if (!report.diagnostics || typeof report.diagnostics !== 'object' || Array.isArray(report.diagnostics) ||
      Buffer.byteLength(JSON.stringify(report.diagnostics), 'utf8') > MAX_DIAGNOSTIC_BYTES)
    throw new Error('Invalid migration diagnostics.')
  for (const [name, value] of Object.entries(report.counts)) {
    if (!/^[a-z][a-zA-Z0-9]{0,63}$/.test(name) || !Number.isSafeInteger(value) || value < 0)
      throw new Error('Invalid migration count.')
  }
}

export function validateMigrationPlan(plan: MigrationPlan): void {
  validateBatchReport(plan)
  if (!outcomes.has(plan.outcome) || !Number.isSafeInteger(plan.operations) || plan.operations < 0 ||
      (plan.outcome === 'ready') !== (plan.operations > 0))
    throw new Error('Invalid migration outcome.')
  if (plan.outcome === 'blocked' && (typeof plan.diagnostics.reason !== 'string' || !plan.diagnostics.reason))
    throw new Error('Blocked migration requires a reason.')
}

/** Timing and invocation metadata are outside the deterministic plan digest. */
export function createMigrationExecution(invocationId: string, clock = Date.now) {
  const started = clock()
  const phases: { name: string; elapsedMs: number }[] = []
  let omittedPhases = 0
  let phase = 'validate-request'
  function advance(name: string) {
    if (!/^[a-z][a-z0-9-]{0,63}$/.test(name)) throw new Error('Invalid migration phase.')
    phase = name
    if (phases.length < MAX_PHASES) phases.push({ name, elapsedMs: Math.max(0, clock() - started) })
    else omittedPhases++
  }
  advance(phase)
  return {
    advance,
    snapshot: () => ({ invocationId, phase, elapsedMs: Math.max(0, clock() - started), phases: [...phases], omittedPhases }),
  }
}
