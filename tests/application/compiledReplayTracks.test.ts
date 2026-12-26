import { expect, it } from 'vitest'
import { CompiledReplayTracks } from '../../apps/api/validation/compiledReplayTracks'
import { simulateReplay } from '../../apps/api/validation/race-verifier'
import { reverseJumpCircuit } from '../fixtures/reverseJumpCircuit'
import { serializeTrack } from '../../src/infrastructure/export/trackExport'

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


it('accepts the larger frozen Cup course only in the Cup profile, retaining point-to-point and ranked bounds', async () => {
  const cache = new CompiledReplayTracks()
  const track = JSON.parse(stage('Long Cup', 2200)).track
  const content = JSON.stringify({ ...track, id: `official-event-${'a'.repeat(64)}`, origin: 'seeded', lighting: 'day',
    terrain: { cellSize: 32, cells: Array.from({ length: 3815 }, (_, index) => ({ column: index % 100, row: 500 + Math.floor(index / 100), kind: 'hill', level: 1 })) } })
  const compiled = await cache.get(content, 1, 'cup')
  expect(compiled.ok).toBe(true)
  expect((await cache.get(content, 1)).ok).toBe(false)
  expect((await cache.get(stage('Long ranked', 2200), 1)).ok).toBe(false)
  expect(await cache.get(content, 2, 'cup')).toEqual({ ok: false, reason: 'Stage requires one run.' })
  const overLimit = JSON.stringify({ ...track, id: `official-event-${'b'.repeat(64)}`, origin: 'seeded', lighting: 'day',
    points: track.points.map((point: { x: number }) => ({ ...point, x: point.x * 2 })) })
  expect((await cache.get(overLimit, 1, 'cup')).ok).toBe(false)
})

it('compiles reversed jump geometry through the shared direction-aware ramp validation', async () => {
  const track = reverseJumpCircuit()
  const content = serializeTrack(track).content
  const cache = new CompiledReplayTracks()
  const compiled = await cache.get(content, 2)
  if (!compiled.ok) throw new Error(`Valid reversed jump route was rejected: ${compiled.reason}`)
  expect(compiled.geometry.reversed).toBe(true)
  expect(compiled.geometry.path.roadSurface.jumpLips).toMatchObject([{ direction: -1 }])
  const cup = await cache.get(JSON.stringify({ ...track, id: `official-event-${'a'.repeat(64)}`, origin: 'seeded' }), 2, 'cup')
  if (!cup.ok) throw new Error(cup.reason)
  expect(cup.geometry.path.roadSurface.jumpLips).toEqual(compiled.geometry.path.roadSurface.jumpLips)

  const invalid = reverseJumpCircuit(Array.from({ length: track.points.length }, (_, index) => index))
  const rejected = await cache.get(serializeTrack(invalid).content, 2)
  expect(rejected).toMatchObject({ ok: false, reason: expect.stringMatching(/jump/i) })
})
