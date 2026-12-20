import { paintTotal } from '../../../../src/domain/progression/carPaint.js'
import { describe, expect, it } from 'vitest'
import { FORGE_PASS, FORGE_LANES, forgeLevel, forgeReward, type ForgeSpin } from '../../../../src/domain/progression/forgePass.js'
import { createProgress, enrollRehearsalPass, advanceRehearsalLevel } from '../../src/progression/progress.js'
import { prepareRehearsalAction, type RehearsalAction } from '../../src/progression/rehearsalActions.js'
import type { RehearsalRun } from '../../src/progression/rehearsalStore.js'

const now = FORGE_PASS.startsAt - 60_000
const context = { now, featured: 'red' as const }
function run(): RehearsalRun {
  return { id: `season-rehearsal:${FORGE_PASS.id}`, kind: 'season-rehearsal', userId: '123',
    seasonId: FORGE_PASS.id, runId: 'a2ef7b0d-3155-4c91-9cd4-b41dec2aceed', expiresAt: FORGE_PASS.startsAt,
    progress: enrollRehearsalPass(createProgress('123', now)), activities: [], transactions: [] }
}

function apply(current: RehearsalRun, action: RehearsalAction, body: Record<string, unknown>) {
  const command = prepareRehearsalAction(action, body, context)
  return command.change(current)
}

function completeRun(): RehearsalRun {
  let current = run()
  for (let i = 0; i < FORGE_PASS.levels; i++) current = { ...current, progress: advanceRehearsalLevel(current.progress) }
  return current
}

function availableSpins(): ForgeSpin[] {
  return Array.from({ length: FORGE_PASS.levels }, (_, index) => index + 1).flatMap(day =>
    FORGE_LANES.filter(lane => forgeReward(day, lane)?.kind === 'spin').map(lane => ({ seasonId: FORGE_PASS.id, day, lane })))
}

describe('isolated rehearsal transitions', () => {
  it('records actual casual activities once and rejects a modified replay without touching live state', () => {
    const initial = run()
    const body = { economyProtocol: 1, id: 'test-race', occurredAt: now, event: { kind: 'race', activities: ['finish', 'win'] } }
    const accepted = apply(initial, 'activity', body)
    expect(accepted.activities).toHaveLength(1)
    expect(initial.activities).toHaveLength(0)
    expect(apply(accepted, 'activity', body)).toBe(accepted)
    expect(() => apply(accepted, 'activity', { ...body, event: { kind: 'race', activities: ['finish'] } })).toThrow()
    expect(accepted.progress.forgePass?.days).toEqual([])
  })

  it('advances only the intended revision and does not invent a quest or Cup completion', () => {
    const initial = run()
    const advanced = apply(initial, 'advance', { expectedRevision: 1 })
    expect(forgeLevel(advanced.progress.forgePass)).toBe(1)
    expect(advanced.progress.forgePass?.days).toEqual([])
    expect(advanced.progress.forgePass?.cups ?? []).toEqual([])
    expect(advanced.progress.forgePass?.rehearsal?.adminLevels).toBe(1)
    expect(() => apply({ ...advanced, progress: { ...advanced.progress, revision: 2 } }, 'advance', { expectedRevision: 1 })).toThrow()
  })

  it('redeems a real earned spin once and returns its original paint receipt on retry', () => {
    const initial = completeRun()
    const spin = availableSpins()[0]
    if (!spin) throw new Error('Missing spin')
    const prepared = prepareRehearsalAction('forge-pass/spin', { ...spin }, context)
    const accepted = prepared.change(initial)
    expect(accepted.progress.ledger.balance).toBe(initial.progress.ledger.balance + 1)
    expect(accepted.transactions).toHaveLength(1)
    const replay = prepareRehearsalAction('forge-pass/spin', { ...spin }, context)
    expect(replay.change(accepted)).toBe(accepted)
    expect(replay.receipts?.(accepted)).toEqual({ transaction: accepted.transactions[0] })
    expect(() => prepared.change(run())).toThrow()
  })

  it('redeems ten real slots together, rejects a mixed replay and preserves all receipts', () => {
    const initial = completeRun()
    const spins = availableSpins().slice(0, 10)
    const command = prepareRehearsalAction('forge-pass/spin-batch', { spins }, context)
    const accepted = command.change(initial)
    expect(accepted.transactions).toHaveLength(10)
    expect(accepted.progress.ledger.balance).toBe(initial.progress.ledger.balance + 10)
    expect(command.change(accepted)).toBe(accepted)
    expect(command.receipts?.(accepted)?.transactions).toEqual(accepted.transactions)
    const first = spins[0]
    if (!first) throw new Error('Missing spin')
    const mixed = apply(initial, 'forge-pass/spin', { ...first })
    expect(() => command.change(mixed)).toThrow()
  })

  it('converts a batch once in the isolated wallet and returns its original receipt', () => {
    const initial = run()
    const inventory = { ...initial.progress.ledger.inventory, cyan: 60 }
    const funded = { ...initial, progress: { ...initial.progress, ledger: { ...initial.progress.ledger,
      inventory, balance: paintTotal(inventory),
      paintGarage: { blue: { owned: ['cyan'] as const, equipped: 'cyan' as const } } } } }
    const body = { car: 'blue', color: 'cyan', expectedRevision: 1, batches: 6, expectedCost: 60 }
    const command = prepareRehearsalAction('paint-convert', body, context)
    const accepted = command.change(funded)
    expect(accepted.progress.ledger.inventory).toMatchObject({ cyan: 0, turquoise: 6 })
    expect(accepted.transactions).toHaveLength(1)
    expect(command.receipts?.(accepted)).toMatchObject({ transaction: { type: 'paint-conversion', delta: { cyan: -60, turquoise: 6 } } })
    const committed = { ...accepted, progress: { ...accepted.progress, revision: 2 } }
    expect(command.change(committed)).toBe(committed)
    const different = prepareRehearsalAction('paint-convert', { ...body, batches: 5, expectedCost: 50 }, context)
    expect(() => different.change(committed)).toThrow()
    expect(funded.progress.ledger.inventory.cyan).toBe(60)
  })
})
