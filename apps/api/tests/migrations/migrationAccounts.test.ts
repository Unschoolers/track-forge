import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { discoverNextMigrationAccount, requireActiveAccount } from '../../src/migrations/migrationAccounts.js'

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

it('refuses work for a deleting account and propagates unexpected database errors', async () => {
  const read = vi.fn<() => Promise<{ resource?: unknown }>>().mockResolvedValueOnce({ resource: {} })
    .mockRejectedValueOnce({ code: 404 }).mockRejectedValueOnce({ code: 403 })
  const players = { item: () => ({ read }) } as unknown as Container
  await expect(requireActiveAccount(players, '111')).rejects.toMatchObject({ status: 410 })
  await expect(requireActiveAccount(players, '111')).resolves.toBeUndefined()
  await expect(requireActiveAccount(players, '111')).rejects.toMatchObject({ code: 403 })
})
