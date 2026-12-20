import { expect, it, vi } from 'vitest'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'
import { createFramingReader } from '@/infrastructure/seasonCardFraming'

const id = winterCardOutfit('blue', 'Common')
const published = { revision: 2, cards: { [id]: { x: 0.1, y: -0.2, scale: 1.4 } } }

it('coalesces concurrent public reads without sending credentials, then allows a fresh read', async () => {
  let complete!: (response: Response) => void
  const transport = vi.fn<typeof fetch>()
    .mockImplementationOnce(() => new Promise(resolve => { complete = resolve }))
    .mockResolvedValueOnce(Response.json({ revision: 3, cards: {} }))
  const read = createFramingReader(transport)
  const first = read()
  const second = read()
  expect(second).toBe(first)
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport).toHaveBeenCalledWith(`${TRACKFORGE_API_BASE}/trackforge/season-card-framing?scenes=1`,
    expect.objectContaining({ credentials: 'omit', signal: expect.any(AbortSignal) }))
  complete(Response.json(published))
  await expect(first).resolves.toEqual(published)
  await expect(second).resolves.toEqual(published)
  await expect(read()).resolves.toEqual({ revision: 3, cards: {} })
  expect(transport).toHaveBeenCalledTimes(2)
})

it('retries after HTTP and transport failures without retaining a rejected promise', async () => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(new Response(null, { status: 503 }))
    .mockRejectedValueOnce(new Error('offline'))
    .mockResolvedValueOnce(Response.json(published))
  const read = createFramingReader(transport)
  await expect(read()).rejects.toThrow('Season card placement unavailable (503)')
  await expect(read()).rejects.toThrow('offline')
  await expect(read()).resolves.toEqual(published)
  expect(transport).toHaveBeenCalledTimes(3)
})

it('rejects invalid documents and malformed JSON, and retries with a valid response', async () => {
  const transport = vi.fn<typeof fetch>()
    .mockResolvedValueOnce(Response.json({ revision: 1, cards: { 'blue:stock-vehicle': { x: 0, y: 0, scale: 1 } } }))
    .mockResolvedValueOnce(Response.json({ revision: 1, cards: { [id]: { x: 0, y: 0, scale: 9 } } }))
    .mockResolvedValueOnce(new Response('{', { status: 200 }))
    .mockResolvedValueOnce(Response.json(published))
  const read = createFramingReader(transport)
  await expect(read()).rejects.toThrow('Invalid published season card placement')
  await expect(read()).rejects.toThrow('Invalid published season card placement')
  await expect(read()).rejects.toThrow()
  await expect(read()).resolves.toEqual(published)
  expect(transport).toHaveBeenCalledTimes(4)
})
