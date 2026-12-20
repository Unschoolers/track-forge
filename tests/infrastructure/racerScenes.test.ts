import { expect, it, vi } from 'vitest'
import { createRacerSceneReader } from '@/infrastructure/racerScenes'
import { TRACKFORGE_API_BASE } from '@/infrastructure/apiBase'

const ref = { id: 'driver', revision: 'a'.repeat(64) }

it('shares a credential-free manifest read across simultaneous tiers of one released revision', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({ Rare: { background: 'hearth' } }))
  const read = createRacerSceneReader(transport)
  expect(await Promise.all([read(ref, 'Common'), read(ref, 'Rare')])).toEqual([{}, { background: 'hearth' }])
  expect(transport).toHaveBeenCalledTimes(1)
  expect(transport).toHaveBeenCalledWith(`${TRACKFORGE_API_BASE}/trackforge/racer-art/driver/${ref.revision}/scenes`,
    { credentials: 'omit', signal: expect.any(AbortSignal) })
})

it('keeps revisions independent', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(Response.json({}))
    .mockResolvedValueOnce(Response.json({ Common: { background: 'circuit' } }))
  const read = createRacerSceneReader(transport)
  expect(await Promise.all([read(ref, 'Common'), read({ ...ref, revision: 'b'.repeat(64) }, 'Common')]))
    .toEqual([{}, { background: 'circuit' }])
})

it('allows retries after an unreleased revision or corrupt response', async () => {
  const transport = vi.fn<typeof fetch>().mockResolvedValueOnce(new Response(null, { status: 404 }))
    .mockResolvedValueOnce(Response.json({ Common: { background: 'https://example.org' } }))
    .mockResolvedValueOnce(Response.json({}))
  const read = createRacerSceneReader(transport)
  await expect(read(ref, 'Common')).rejects.toThrow('404')
  await expect(read(ref, 'Common')).rejects.toThrow('background')
  await expect(read(ref, 'Common')).resolves.toEqual({})
})
