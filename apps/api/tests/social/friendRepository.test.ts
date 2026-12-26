import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import type { Container } from '@azure/cosmos'
import { expect, it } from 'vitest'
import { FRIEND_REQUEST_MS } from '../../../../src/domain/progression/friends.js'
import { FRIEND_PARTITION, friendEdges, mutateFriendship, purgeFriendStep, type Edge } from '../../src/social/friendRepository.js'

type Row = { id: string; userId: string; owner: string; edges: Edge[]; _etag: string }
type Write = { operationType: 'Create' | 'Replace'; id?: string; ifMatch?: string; resourceBody: Row }
const now = 1_800_000_000_000

function store() {
  const rows = new Map<string, Row>()
  let revision = 0
  function seed(row: Row) { rows.set(row.id, { ...structuredClone(row), _etag: String(++revision) }) }
  const container = {
    item: (id: string, partition: string) => {
      expect(partition).toBe(FRIEND_PARTITION)
      return {
        read: async () => ({ resource: structuredClone(rows.get(id)) }),
        replace: async (row: Row, options: { accessCondition: { condition: string } }) => {
          if (rows.get(id)?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
          seed(row)
        },
        delete: async (options: { accessCondition: { condition: string } }) => {
          if (rows.get(id)?._etag !== options.accessCondition.condition) throw { statusCode: 412 }
          rows.delete(id)
        },
      }
    },
    items: {
      batch: async (operations: Write[], partition: string) => {
        expect(partition).toBe(FRIEND_PARTITION)
        const conflict = operations.some(op => op.operationType === 'Create'
          ? rows.has(op.resourceBody.id) : rows.get(op.resourceBody.id)?._etag !== op.ifMatch)
        if (!conflict) {
          for (const operation of operations) seed(operation.resourceBody)
        }
        return { result: operations.map(() => ({ statusCode: conflict ? 412 : 200 })) }
      },
      query: (spec: { parameters: { name: string; value: string }[] }, options: { partitionKey: string }) => {
        expect(options.partitionKey).toBe(FRIEND_PARTITION)
        const owner = spec.parameters.find(item => item.name === '@owner')?.value
        return { fetchAll: async () => ({ resources: [...rows.values()].filter(row => row.edges.some(edge => edge.peer === owner)).map(row => row.owner).slice(0, 1) }) }
      },
    },
  } as unknown as Container
  return { container, rows }
}

it('commits mutual pending edges exactly once under crossing and concurrent requests, then requires recipient consent', async () => {
  const { container } = store()
  await Promise.all([mutateFriendship(container, '111', '222', now, { action: 'request' }), mutateFriendship(container, '222', '111', now, { action: 'request' })])
  const a = requireFixture((await friendEdges(container, '111', now))[0])
  const b = requireFixture((await friendEdges(container, '222', now))[0])
  expect(a.id).toBe(b.id)
  expect([a.state, b.state].sort()).toEqual(['incoming', 'outgoing'])
  const sender = a.state === 'outgoing' ? '111' : '222'
  const receiver = sender === '111' ? '222' : '111'
  await expect(mutateFriendship(container, sender, receiver, now, { action: 'accept', expected: a.id })).rejects.toMatchObject({ status: 403 })
  await mutateFriendship(container, receiver, sender, now, { action: 'accept', expected: a.id })
  expect(await friendEdges(container, sender, now)).toMatchObject([{ id: a.id, state: 'accepted' }])
  expect(await friendEdges(container, receiver, now)).toMatchObject([{ id: a.id, state: 'accepted' }])
  await mutateFriendship(container, sender, receiver, now, { action: 'remove', expected: a.id })
  expect(await friendEdges(container, sender, now)).toEqual([])
  expect(await friendEdges(container, receiver, now)).toEqual([])
})

it('returns the committed or existing request edge without changing its stable identity', async () => {
  const { container } = store()
  const created = await mutateFriendship(container, '111', '222', now, { action: 'request' })
  expect(created).toMatchObject({ peer: '222', state: 'outgoing', createdAt: now })
  const repeated = await mutateFriendship(container, '111', '222', now + 1, { action: 'request' })
  expect(repeated).toEqual(created)
  const incoming = await mutateFriendship(container, '222', '111', now + 2, { action: 'request' })
  expect(incoming).toEqual({ ...created, peer: '111', state: 'incoming' })
})

it('rejects stale accept after expiry and a replacement request, and limits new requests', async () => {
  const { container } = store()
  await mutateFriendship(container, '111', '222', now, { action: 'request' })
  const old = requireFixture((await friendEdges(container, '111', now))[0])
  const later = now + FRIEND_REQUEST_MS
  expect(await friendEdges(container, '222', later)).toEqual([])
  await mutateFriendship(container, '111', '222', later, { action: 'request' })
  await expect(mutateFriendship(container, '222', '111', later, { action: 'accept', expected: old.id })).rejects.toMatchObject({ status: 409 })
  for (let i = 0; i < 9; i++) await mutateFriendship(container, '111', String(300 + i), later, { action: 'request' })
  await expect(mutateFriendship(container, '111', '999', later, { action: 'request' })).rejects.toMatchObject({ status: 429 })
})

it('erases both sides including expired reverse references independently pruned from the owner list', async () => {
  const { container, rows } = store()
  await mutateFriendship(container, '111', '222', now, { action: 'request' })
  await mutateFriendship(container, '111', '333', now + FRIEND_REQUEST_MS, { action: 'request' })
  for (let i = 0; i < 6; i++) if (await purgeFriendStep(container, '111')) break
  expect([...rows.values()].some(row => row.owner === '111' || row.edges.some(edge => edge.peer === '111'))).toBe(false)
})

it('rechecks authorization before the transactional write', async () => {
  const { container } = store()
  let calls = 0
  await expect(mutateFriendship(container, '111', '222', now, { action: 'request', authorize: async () => {
    if (++calls > 1) throw new Error('Blocked')
  } })).rejects.toThrow('Blocked')
  expect(await friendEdges(container, '111', now)).toEqual([])
  expect(await friendEdges(container, '222', now)).toEqual([])
})
