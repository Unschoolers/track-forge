import type { Container } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { countAccountProviders, queryPlayerAccountTypes, readPlayerAccountTypes } from '../../src/admin/playerAccountMix.js'

const guest = (letter: string) => `guest_${letter.repeat(32)}`

function container(pages: unknown[][]) {
  let index = 0
  const fetchNext = vi.fn(async () => ({ resources: pages[index++] }))
  const query = vi.fn(() => ({ hasMoreResults: () => index < pages.length, fetchNext }))
  return { players: { items: { query } } as unknown as Container, query, fetchNext }
}

it('projects only identity classification fields for active owners and never returns subjects', async () => {
  const { players, query, fetchNext } = container([
    [
      { userId: guest('a'), kind: 'guest', state: 'active', hasSubject: false, linked: false },
      { userId: guest('b'), kind: 'registered', state: 'active', linkProvider: 'email', linked: true, hasSubject: true, linkSubject: 'private' },
      { userId: guest('c'), kind: 'registered', state: 'active', linked: true, hasSubject: true },
    ],
    [
      { userId: guest('d'), kind: 'guest', state: 'linking', linked: true, hasSubject: true },
      { userId: guest('e'), kind: 'registered', state: 'active', linked: false, hasSubject: false },
      { userId: guest('f'), kind: 'guest', state: 'active', linked: false, hasSubject: false },
      { userId: guest('f'), kind: 'guest', state: 'active', linked: false, hasSubject: false },
      { userId: guest('0'), kind: 'registered', state: 'active', linked: true },
    ],
  ])
  const owners = ['a', 'b', 'c', 'd', 'e', 'f', '1'].map(guest)
  const types = await queryPlayerAccountTypes(players, [...owners, '123', guest('a')])
  expect(countAccountProviders([...owners, '123'], types)).toEqual({ email: 1, google: 2, guest: 1, unknown: 4 })
  expect(types.has(guest('0'))).toBe(false)
  expect(JSON.stringify([...types])).not.toContain('private')
  expect(fetchNext).toHaveBeenCalledTimes(2)
  const [spec, options] = query.mock.calls[0] as unknown as [{ query: string; parameters: { name: string; value: string[] }[] }, { maxItemCount: number }]
  expect(spec.query).toContain('IS_STRING(c.linkSubject) AS linked')
  expect(spec.query).toContain('ARRAY_CONTAINS(@owners, c.userId)')
  expect(spec.query.split(' FROM ')[0]).toBe('SELECT c.userId, c.kind, c.state, c.linkProvider, IS_STRING(c.linkSubject) AS linked, IS_DEFINED(c.linkSubject) AS hasSubject')
  expect(spec.parameters).toEqual([{ name: '@owners', value: owners }])
  expect(options.maxItemCount).toBe(250)
})

it('treats absent, malformed and transitioning identities as unknown', async () => {
  const { players } = container([[
    { userId: guest('a'), kind: 'guest', state: 'active', hasSubject: true },
    { userId: guest('b'), kind: 'registered', state: 'active', linked: true, linkProvider: 'other' },
    { userId: guest('c'), kind: 'registered', state: 'purging', linked: true },
    { userId: guest('d'), kind: 'guest', state: 'active', hasSubject: false, linkProvider: null },
  ]])
  const owners = ['a', 'b', 'c', 'd', 'e'].map(guest)
  expect(countAccountProviders(owners, await queryPlayerAccountTypes(players, owners))).toEqual({ email: 0, google: 0, guest: 0, unknown: 5 })
})

it('avoids identity storage entirely for numeric Google IDs', async () => {
  expect(await readPlayerAccountTypes({}, ['123', '456'])).toEqual(new Map())
  const { players, query } = container([])
  expect(await queryPlayerAccountTypes(players, ['123'])).toEqual(new Map())
  expect(query).not.toHaveBeenCalled()
})

it('rejects incomplete reads and over-budget owner sets', async () => {
  const { players, fetchNext } = container(Array.from({ length: 21 }, () => []))
  await expect(queryPlayerAccountTypes(players, [guest('a')])).rejects.toThrow('read budget')
  expect(fetchNext).toHaveBeenCalledTimes(20)
  const many = Array.from({ length: 5001 }, (_, i) => `guest_${i.toString(16).padStart(32, '0')}`)
  const limited = container([])
  await expect(queryPlayerAccountTypes(limited.players, many)).rejects.toThrow('read budget')
  expect(limited.query).not.toHaveBeenCalled()
})
