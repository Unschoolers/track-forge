import type { Container, FeedOptions, SqlQuerySpec } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { auditLegacyFootprintWithContainers } from '../../src/auth/legacyFootprintAudit.js'
import { digest } from '../../src/tracks/trackBackup.js'

type Query = { name: string; spec: SqlQuerySpec; options: FeedOptions }
function fixture(respond: (query: Query) => unknown[][] = () => [[]]) {
  const queries: Query[] = []
  const container = (name: string) => ({ items: { query: (spec: SqlQuerySpec, options: FeedOptions) => {
    const query = { name, spec, options }; queries.push(query)
    const pages = respond(query); let index = 0
    return { fetchNext: async () => ({ resources: pages[index++] }), hasMoreResults: () => index < pages.length }
  } } }) as unknown as Container
  return { queries, audit: (owner = '123') => auditLegacyFootprintWithContainers(owner, container) }
}

it('returns no evidence only after all bounded read-only checks complete', async () => {
  const { audit, queries } = fixture()
  await expect(audit()).resolves.toBe('noEvidence')
  expect(queries.map(query => query.name)).toEqual(expect.arrayContaining(['players', 'tracks', 'records', 'ghosts', 'sessions', 'inbox', 'cups']))
  expect(queries[0]?.options.partitionKey).toBe('123')
  expect(queries.every(query => query.spec.query.startsWith('SELECT '))).toBe(true)
  await expect(audit('guest_123')).rejects.toThrow('Invalid legacy account subject')
})

it('recognizes owner data in every container and the exact player partition', async () => {
  for (const name of ['players', 'tracks', 'records', 'ghosts', 'sessions', 'inbox', 'cups']) {
    const { audit } = fixture(query => query.name === name && query.spec.query.includes('c.userId = @owner') ? [[{ id: 'item' }]] : [[]])
    await expect(audit()).resolves.toBe('existing')
  }
  await expect(fixture(query => query.options.partitionKey === '123' ? [[{ id: 'account-deletion-v1' }]] : [[]]).audit()).resolves.toBe('existing')
})

it('recognizes ownerless legacy Cup records on later pages without attributing unrelated rows', async () => {
  const board = digest('board')
  const row = (owner: string) => ({ id: digest(JSON.stringify(['casual-cup-best', board, owner])), kind: 'casual-cup-best', leaderboardId: board })
  const respond = (query: Query) => query.spec.query.includes('casual-cup-best') ? [[row('456')], [row('123')]] : [[]]
  await expect(fixture(respond).audit()).resolves.toBe('existing')
  await expect(fixture(query => query.spec.query.includes('casual-cup-best') ? [[row('456')]] : [[]]).audit()).resolves.toBe('noEvidence')
})

it('fails closed on uncertain ghost history, invalid rows, read failure or exhausted budget', async () => {
  await expect(fixture(query => query.spec.query.includes('verified-ghost') ? [[{ id: 'ghost' }]] : [[]]).audit()).rejects.toThrow('cannot be attributed')
  await expect(fixture(query => query.spec.query.includes('casual-cup-best') ? [[{ id: 'bad' }]] : [[]]).audit()).rejects.toThrow('Invalid legacy Cup history')
  const broken = vi.fn(() => { throw new Error('read failed') })
  await expect(auditLegacyFootprintWithContainers('123', broken)).rejects.toThrow('read failed')
  await expect(fixture(query => query.spec.query.includes('casual-cup-best') ? Array.from({ length: 101 }, () => []) : [[]]).audit()).rejects.toThrow('read budget')
})

it('detects friendship references, announcement membership and personal ghost partitions', async () => {
  for (const predicate of [
    (query: Query) => query.spec.query.includes('ARRAY_CONTAINS(c.edges'),
    (query: Query) => query.spec.query.includes('ARRAY_CONTAINS(c.members'),
    (query: Query) => query.name === 'ghosts' && query.options.partitionKey === digest(JSON.stringify(['personal-sync', '123'])),
  ]) await expect(fixture(query => predicate(query) ? [[{ id: 'item' }]] : [[]]).audit()).resolves.toBe('existing')
})

it('attributes a retained ghost to a different player only through a validated best record', async () => {
  const board = digest('board')
  const id = digest(JSON.stringify(['player', '456']))
  const ghostId = digest(JSON.stringify([board, id]))
  const { audit } = fixture(query => {
    if (query.spec.query.includes('verified-best')) return [[{ id, kind: 'verified-best', leaderboardId: board, userId: '456' }]]
    if (query.spec.query.includes('verified-ghost')) return [[{ id: digest('version'), ghostId }]]
    return [[]]
  })
  await expect(audit()).resolves.toBe('noEvidence')
})

it('recognizes a candidate verified best found during the history scan', async () => {
  const board = digest('board')
  const id = digest(JSON.stringify(['player', '123']))
  await expect(fixture(query => query.spec.query.includes('verified-best')
    ? [[{ id, kind: 'verified-best', leaderboardId: board, userId: '123' }]] : [[]]).audit()).resolves.toBe('existing')
})
