import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { assertApprovedPlan, discoverNextMigrationAccount, planCandidateGroups, planMissingDestinations, planDigest, type MigrationCandidate, type OperatorPlan } from './inboxChallengeOperatorV1.js'

const fingerprint = 'a'.repeat(64)
const canonical = 'inbox-course-' + fingerprint
function row(key: string, ready = true, current = true): MigrationCandidate {
  return { key, canonical: ready, current, fingerprint, hash: 'b'.repeat(64) }
}

it('selects a deterministic current canonical destination and ignores other authored courses', () => {
  const candidates = [row('legacy', false), row('previous'), row(canonical), { ...row('different'), fingerprint: 'c'.repeat(64) }]
  const result = planCandidateGroups(candidates, new Set())
  expect(result.requests.map(request => [request.sourceKey, request.targetKey])).toEqual([['legacy', canonical], ['previous', canonical]])
  expect(planCandidateGroups([...candidates].reverse(), new Set())).toEqual(result)
})

it('preserves referenced destinations and refuses conflicting fences or legacy-only groups', () => {
  expect(planCandidateGroups([row('legacy', false), row('previous'), row(canonical)], new Set(['previous'])).requests
    .every(request => request.targetKey === 'previous')).toBe(true)
  expect(planCandidateGroups([row('previous'), row(canonical)], new Set(['previous', canonical]))).toEqual({ requests: [], deferredGroups: 1 })
  expect(planCandidateGroups([row('legacy', false), row('not-current', true, false)], new Set())).toEqual({ requests: [], deferredGroups: 1 })
})

it('rejects a changed cohort, snapshot or cleanup plan before execution', () => {
  const plan: OperatorPlan = { version: 1, accounts: ['111'], retirements: [], history: [], deferredGroups: 0, retainedHistoricalRows: 0 }
  const approved = planDigest(plan)
  expect(() => assertApprovedPlan(plan, approved)).not.toThrow()
  expect(() => assertApprovedPlan(plan, undefined)).toThrow('plan changed')
  expect(() => assertApprovedPlan({ ...plan, accounts: ['222'] }, approved)).toThrow('plan changed')
  expect(() => assertApprovedPlan({ ...plan, history: [{ owner: '111', history: { key: 'legacy', id: 'c'.repeat(64), hash: 'b'.repeat(64), etag: 'changed' } }] }, approved)).toThrow('plan changed')
})

it('plans a canonical destination even if every cloud row is legacy', () => {
  const candidates = [row('legacy-b', false), row('legacy-a', false, false)]
  expect(planMissingDestinations(candidates, new Set(), new Set(candidates.map(item => item.key)))).toEqual([
    { source: candidates[1], targetKey: canonical, pendingRetirements: 2 },
  ])
  expect(planMissingDestinations([row('legacy', false), row('old-canonical', true, false)], new Set(), new Set(['legacy', 'old-canonical']))).toMatchObject([
    { targetKey: 'old-canonical', pendingRetirements: 1 },
  ])
  expect(planMissingDestinations(candidates, new Set(), new Set([canonical]))).toEqual([])
})

it('discovers all private account owners by ordered cursor without an input list', async () => {
  const owners = ['111', '222', '333']
  const query = vi.fn((spec: { query: string; parameters: { name: string; value: string }[] }) => {
    const after = spec.parameters.find(p => p.name === '@after')?.value ?? ''
    const pages = [[], owners.filter(owner => owner > after).slice(0, 1)]
    return { hasMoreResults: () => pages.length > 0, fetchNext: async () => ({ resources: pages.shift() ?? [] }) }
  })
  const container = { items: { query } } as unknown as Container
  let after = ''
  for (const owner of owners) {
    expect(await discoverNextMigrationAccount(container, after)).toBe(owner)
    after = owner
  }
  expect(await discoverNextMigrationAccount(container, after)).toBeUndefined()
  expect(query.mock.calls.every(([spec]) => spec.query.includes('DISTINCT') && spec.parameters.some(p => p.name === '@kind' && p.value === 'personal-sync'))).toBe(true)
})
