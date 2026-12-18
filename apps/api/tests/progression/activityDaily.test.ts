import { createHash } from 'node:crypto'
import { expect, it } from 'vitest'
import { activityChange, emptyActivityDaily } from '../../src/progression/activityDaily.js'
import { activityReceipt } from '../../src/progression/verifiedActivity.js'

const now = Date.UTC(2026, 11, 18, 23, 59)
it('classifies receipts without changing canonical fingerprints', () => {
  const receipt = (event: Parameters<typeof activityReceipt>[1]['event'], casual = false) =>
    activityReceipt('player', { id: 'race-1', occurredAt: now, event }, now, casual)
  const first = receipt({ kind: 'race', activities: ['finish', 'win'], car: 'red' })
  expect(first.summary).toEqual({ kind: 'finish', car: 'red' })
  expect(first.fingerprint).toBe(receipt({ kind: 'race', activities: ['win', 'finish', 'finish'], car: 'red' }).fingerprint)
  expect(receipt({ kind: 'race', activities: ['win'] }, true).summary).toEqual({ kind: 'win-only' })
  expect(receipt({ kind: 'build', trackId: 'track' }).summary).toEqual({ kind: 'build' })
  expect(() => receipt({ kind: 'race', activities: ['win'] })).toThrow()
})

it('counts legacy, builds, finishes and win-only separately by UTC date', () => {
  const totals = emptyActivityDaily()
  const summaries = [undefined, { kind: 'build' }, { kind: 'finish', car: 'red' }, { kind: 'finish' }, { kind: 'win-only' }]
  for (const summary of summaries) {
    const change = activityChange({ kind: 'activity-receipt', occurredAt: now, summary })
    expect(change?.date).toBe('2026-12-18')
    change?.apply(totals)
  }
  expect(totals).toEqual({ legacy: 1, builds: 1, finishes: 2, winOnly: 1, unknownCar: 1,
    byCar: { blue: 0, red: 1, green: 0, yellow: 0 } })
  expect(activityChange({ kind: 'player' })).toBeNull()
})

it('rejects malformed summaries and timestamps', () => {
  for (const summary of [null, {}, { kind: 'finish', car: 'invalid' }, { kind: 'build', car: 'red' }]) {
    expect(() => activityChange({ kind: 'activity-receipt', occurredAt: now, summary })).toThrow()
  }
  for (const occurredAt of [undefined, -1, NaN, 1.2, Number.MAX_SAFE_INTEGER]) {
    expect(() => activityChange({ kind: 'activity-receipt', occurredAt })).toThrow()
  }
})

it('recovers all historical race combinations using the pre-summary wire format', () => {
  const totals = emptyActivityDaily()
  const variants = ['finish', 'finish,win', 'finish,multiplayer', 'finish,ghost',
    'finish,multiplayer,win', 'finish,ghost,win', 'finish,ghost,multiplayer', 'finish,ghost,multiplayer,win', 'win']
  for (const flags of variants) {
    for (const car of [undefined, 'blue', 'green', 'red', 'yellow']) {
      const canonical = ['race', flags.split(','), ...(car ? [car] : [])]
      const fingerprint = createHash('sha256').update(JSON.stringify([now, canonical])).digest('hex')
      activityChange({ kind: 'activity-receipt', occurredAt: now, fingerprint })?.apply(totals)
    }
  }
  expect(totals).toEqual({ finishes: 40, unknownCar: 8, builds: 0, winOnly: 5, legacy: 0,
    byCar: { blue: 8, green: 8, red: 8, yellow: 8 } })
})

it('requires exact historical evidence and keeps unmatched builds unclassified', () => {
  const totals = emptyActivityDaily()
  const race = activityReceipt('p', { id: 'r', occurredAt: now, event: { kind: 'race', activities: ['win', 'finish'], car: 'blue' } }, now)
  const build = activityReceipt('p', { id: 'b', occurredAt: now, event: { kind: 'build', trackId: 'original' } }, now)
  activityChange({ ...race, summary: undefined })?.apply(totals)
  activityChange({ ...race, occurredAt: now - 1, summary: undefined })?.apply(totals)
  activityChange({ ...build, summary: undefined })?.apply(totals)
  expect(totals).toMatchObject({ finishes: 1, byCar: { blue: 1 }, legacy: 2, builds: 0 })
})
