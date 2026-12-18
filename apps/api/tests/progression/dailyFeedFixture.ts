import type { Container } from '@azure/cosmos'
import { vi } from 'vitest'

export function fixture(changes: unknown[]) {
  const rows = new Map<string, unknown>()
  const readNext = vi.fn().mockResolvedValue({ statusCode: 304, continuationToken: 'end' })
    .mockResolvedValueOnce({ statusCode: 200, continuationToken: 'first', result: changes })
  const getChangeFeedIterator = vi.fn(() => ({ readNext }))
  const players = { items: { getChangeFeedIterator } } as unknown as Container
  const batch = vi.fn(async (ops: { resourceBody: { id: string } }[], _partition: string) => {
    for (const op of ops) rows.set(op.resourceBody.id, { ...op.resourceBody, _etag: 'revision' })
    return { result: ops.map(() => ({ statusCode: 201 })) }
  })
  const store = { items: { batch }, item: (id: string) => ({
    read: async () => ({ resource: structuredClone(rows.get(id)) }),
  }) } as unknown as Container
  return { players, store, batch, readNext, getChangeFeedIterator }
}
