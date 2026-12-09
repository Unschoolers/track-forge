import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { assertApprovedPlan, discoverNextMigrationAccount, planCandidateGroups, planDigest, type MigrationCandidate, type OperatorPlan } from './inboxChallengeOperatorV1.js'

const fingerprint = 'a'.repeat(64)
const canonical = 'inbox-course-' + fingerprint
const planGroups = (rows: readonly MigrationCandidate[], pinned = new Set<string>(), occupied = new Set(rows.map(item => item.key))) => planCandidateGroups(rows, pinned, occupied)
function row(key: string, ready = true, current = true): MigrationCandidate {
  return { key, canonical: ready, current, fingerprint, hash: 'b'.repeat(64) }
}

it('selects a deterministic current canonical destination and ignores other authored courses', () => {
  const candidates = [row('legacy', false), row('previous'), row(canonical), { ...row('different'), fingerprint: 'c'.repeat(64) }]
  const result = planGroups(candidates)
  expect(result.requests.map(request => [request.sourceKey, request.targetKey])).toEqual([['legacy', canonical], ['previous', canonical]])
  expect(planGroups([...candidates].reverse())).toEqual(result)
})

it('preserves referenced destinations and refuses conflicting fences', () => {
  expect(planGroups([row('legacy', false), row('previous'), row(canonical)], new Set(['previous'])).requests
    .every(request => request.targetKey === 'previous')).toBe(true)
  expect(planGroups([row('previous'), row(canonical)], new Set(['previous', canonical]))).toEqual({ requests: [], missing: [], deferredGroups: 1 })
  expect(planGroups([row('legacy', false), row('not-current', true, false)]).requests).toEqual([])
})

it('rejects a changed cohort, snapshot or cleanup plan before execution', () => {
  const plan: OperatorPlan = { version: 1, owner: '111', destinations: [], retirements: [], history: [], deferredGroups: 0, retainedHistoricalRows: 0 }
  const approved = planDigest(plan)
  expect(() => assertApprovedPlan(plan, approved)).not.toThrow()
  expect(() => assertApprovedPlan(plan, undefined)).toThrow('plan changed')
  expect(() => assertApprovedPlan({ ...plan, owner: '222' }, approved)).toThrow('plan changed')
  expect(() => assertApprovedPlan({ ...plan, history: [{ key: 'legacy', id: 'c'.repeat(64), hash: 'b'.repeat(64), etag: 'changed' }] }, approved)).toThrow('plan changed')
})

it('plans a canonical destination even if every cloud row is legacy', () => {
  const candidates = [row('legacy-b', false), row('legacy-a', false, false)]
  expect(planGroups(candidates).missing).toEqual([
    { source: candidates[1], targetKey: canonical, pendingRetirements: 2 },
  ])
  expect(planGroups([row('legacy', false), row('old-canonical', true, false)]).missing).toMatchObject([
    { targetKey: 'old-canonical', pendingRetirements: 1 },
  ])
  expect(planGroups(candidates, new Set(), new Set([canonical])).missing).toEqual([])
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
  expect(query.mock.calls.every(([spec]) => spec.query.includes('TOP 1 VALUE') && !spec.query.includes('DISTINCT') && spec.query.includes('ORDER BY c.userId ASC') && spec.parameters.some(p => p.name === '@kind' && p.value === 'personal-sync'))).toBe(true)
})

it('continues past undefined SDK result pages and completes normally at exhaustion', async () => {
  const pages: (string[] | undefined)[] = [undefined, [], undefined, ['222']]
  const query = vi.fn(() => ({
    hasMoreResults: () => pages.length > 0,
    fetchNext: async () => ({ resources: pages.shift() }),
  }))
  const container = { items: { query } } as unknown as Container
  expect(await discoverNextMigrationAccount(container, '111')).toBe('222')
  expect(pages).toEqual([])
  pages.push(undefined, [])
  expect(await discoverNextMigrationAccount(container, '222')).toBeUndefined()
  expect(pages).toEqual([])
})

it('does not mistake a failed Cosmos request for account enumeration completion', async () => {
  const error = new TypeError('Unexpected SDK failure')
  const container = { items: { query: () => ({
    hasMoreResults: () => true, fetchNext: async () => { throw error },
  }) } } as unknown as Container
  await expect(discoverNextMigrationAccount(container, '111')).rejects.toBe(error)
})
