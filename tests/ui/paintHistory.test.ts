// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createPaintHistory } from '@/ui/components/paintHistory'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'

const tx = (sequence: number, delta: PaintTransaction['delta'], type: PaintTransaction['type']): PaintTransaction => ({
  id: 'paint:test:' + sequence, sequence, timestamp: 500, kind: 'paint-transaction', schemaVersion: 1,
  economyVersion: 1, type, sourceId: 'test:' + sequence, delta,
})

it('renders exact committed colors and pages older transactions only on demand', async () => {
  const load = vi.fn().mockResolvedValueOnce({ items: [tx(3, { silver: 1, cyan: 9 }, 'quest-reward')], nextBefore: 3 })
    .mockResolvedValueOnce({ items: [tx(2, { violet: -30 }, 'paint-purchase'), tx(1, {}, 'opening-balance')] })
  const { root, dispose } = createPaintHistory(load, vi.fn())
  await vi.waitFor(() => expect(root.textContent).toContain('Silver +1'))
  expect(root.textContent).toContain('Cyan +9')
  expect(load).toHaveBeenCalledOnce()
  root.querySelector<HTMLButtonElement>('[data-action="paint-history-more"]')?.click()
  await vi.waitFor(() => expect(root.textContent).toContain('Violet -30'))
  expect(load).toHaveBeenLastCalledWith(3, expect.any(AbortSignal))
  expect(root.querySelectorAll('.paint-history-row')).toHaveLength(3)
  dispose()
})

it('cancels late history results when leaving the collection', async () => {
  let finish!: (value: { items: PaintTransaction[] }) => void
  const load = vi.fn((_cursor?: number, _signal?: AbortSignal) => new Promise<{ items: PaintTransaction[] }>(resolve => { finish = resolve }))
  const { root, dispose } = createPaintHistory(load, vi.fn())
  dispose()
  expect(load.mock.calls[0]?.[1]?.aborted).toBe(true)
  finish({ items: [tx(1, {}, 'opening-balance')] })
  await Promise.resolve()
  expect(root.querySelector('.paint-history-row')).toBeNull()
})
