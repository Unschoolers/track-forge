import { expect, it } from 'vitest'
import { CompiledReplayTracks } from '../../apps/api/validation/compiledReplayTracks'
import { simulateReplay } from '../../apps/api/validation/race-verifier'

function stage(name: string, spacing = 100): string {
  return JSON.stringify({ format: 'trackforge-track', formatVersion: 1,
    track: { id: 'same-id', name, routeKind: 'point-to-point', version: 8,
      points: Array.from({ length: 13 }, (_, i) => ({ x: i * spacing, y: 0, surface: 'street' })),
      trees: [], terrain: { cellSize: 32, cells: [] } } })
}

it('reuses only exact validated track content and evicts the least recently used geometry', async () => {
  const cache = new CompiledReplayTracks()
  const a = stage('A'), b = stage('B', 110), c = stage('C', 120)
  const first = await cache.get(a, 1)
  const second = await cache.get(b, 1)
  if (!first.ok || !second.ok) throw new Error('Invalid cache fixture.')
  const hit = await cache.get(a, 1)
  expect(hit).toEqual(first)
  if (!hit.ok) throw new Error('Cache hit failed.')
  expect(hit.geometry.path).toBe(first.geometry.path)
  expect(second.geometry.path.totalLength).not.toBe(first.geometry.path.totalLength)
  expect(await cache.get(a, 2)).toEqual({ ok: false, reason: 'Stage requires one run.' })
  expect((await cache.get(c, 1)).ok).toBe(true)
  const retained = await cache.get(a, 1)
  if (!retained.ok) throw new Error('Missing retained geometry.')
  expect(retained.geometry.path).toBe(first.geometry.path)
  const rebuilt = await cache.get(b, 1)
  if (!rebuilt.ok) throw new Error('Missing rebuilt geometry.')
  expect(rebuilt.geometry.path).not.toBe(second.geometry.path)
  expect(rebuilt.geometry.path.points).toEqual(second.geometry.path.points)
  expect((await cache.get('invalid JSON', 1)).ok).toBe(false)
})

it('produces identical complete replay results after intervening invalid and different-car runs', async () => {
  const content = stage('Parity')
  const setup = { car: 'blue' as const, laps: 1, seed: 123 }
  const controls = [[3600, 0, 1, 0, 0]]
  const first = await simulateReplay(content, setup, controls)
  expect(first.finished).toBe(true)
  expect((await simulateReplay(content, setup, [[1, 0, 0, 0, 0]])).finished).toBe(false)
  expect((await simulateReplay(content, { ...setup, car: 'red' }, controls)).finished).toBe(true)
  expect(await simulateReplay(content, setup, controls)).toEqual(first)
})
