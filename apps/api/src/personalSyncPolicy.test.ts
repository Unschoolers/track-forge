import { expect, it } from 'vitest'

const url = new URL('../dist/apps/api/src/personal-sync-policy.mjs', import.meta.url)
const { consolidationPlan } = await import(url.href) as {
  consolidationPlan(kind: 'ghost' | 'score' | 'track', key: string, snapshots: { id: string; content: string; createdAt: number }[]):
    { remove: string[]; content?: string }
}
const snapshot = (id: string, value: unknown, createdAt = 0) => ({ id, content: JSON.stringify(value), createdAt })
const ghostKey = 'track|123|0|forward|blue|1'
const ghost = (time: number) => ({
  car: 'blue', time, frames: [
    { t: 0, x: 0, y: 0, z: 0, angle: 0, structureRunId: null },
    { t: time, x: 1, y: 0, z: 0, angle: 0, structureRunId: null },
  ],
})
const score = (time: number, car = 'blue') => ({ time, car, difficulty: 'normal', recordedAt: time,
  category: { course: 'track|123', laps: 1, mode: 'normal' } })

it('retains the fastest valid ghost, never the newest slower one or malformed data', () => {
  const best = snapshot('fast', ghost(8), 1)
  const result = consolidationPlan('ghost', ghostKey, [best, snapshot('slow', ghost(12), 2),
    snapshot('invalid', { ...ghost(1), frames: [] }, 3)])
  expect(result.content).toBe(best.content)
  expect(result.remove).toEqual(['slow'])
})
it('retains distinct race setups and chooses the same equal-time ghost irrespective of input order', () => {
  const a = snapshot('a', ghost(8))
  const b = snapshot('b', { ...ghost(8), splits: [4, 8] })
  const result = consolidationPlan('ghost', ghostKey, [a, b])
  expect(consolidationPlan('ghost', ghostKey, [b, a])).toEqual(result)
  expect(consolidationPlan('ghost', 'track|123|0|forward|red|1', [a, b]).remove).toEqual([])
})
it('merges distinct scores and retains five best per category, independent of input order', () => {
  const a = snapshot('a', [score(1), score(3), score(5), score(7), score(9), score(11, 'red')])
  const b = snapshot('b', [score(1), score(2), score(4), score(6), score(8)])
  const result = consolidationPlan('score', 'track', [a, b])
  expect(result.remove).toEqual(expect.arrayContaining(['a', 'b']))
  expect(JSON.parse(result.content!).map((value: { time: number }) => value.time)).toEqual([1, 2, 3, 4, 5, 11])
  expect(consolidationPlan('score', 'track', [b, a])).toEqual(result)
})
it('keeps unknown score fields and distinct track revisions, signatures, names and timestamps', () => {
  const a = snapshot('a', [score(1)])
  const b = snapshot('b', [{ ...score(2), futureField: true }])
  expect(consolidationPlan('score', 'track', [a, b]).remove).toEqual([])
  const track = { id: 'track', name: 'Circuit', raceRevision: 1, updatedAt: 1, points: [1, 2], signedSource: 'original' }
  const original = snapshot('original', track, 1)
  const reordered = snapshot('same', { points: track.points, signedSource: track.signedSource, updatedAt: 1, raceRevision: 1, name: track.name, id: track.id }, 2)
  const edited = snapshot('edited', { ...track, raceRevision: 2, points: [1, 3] }, 3)
  const renamed = snapshot('renamed', { ...track, name: 'Renamed' }, 4)
  const stamped = snapshot('stamped', { ...track, updatedAt: 2 }, 5)
  const result = consolidationPlan('track', 'track', [original, reordered, edited, renamed, stamped])
  expect(result.remove).toEqual(['original'])
  expect(result.content).toBe(reordered.content)
})
