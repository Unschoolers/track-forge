import { deepStrictEqual, equal, notDeepStrictEqual, ok } from 'node:assert/strict'
import { test } from 'vitest'
import { createRacerMotion, reactionMs } from '../../src/presentation/racerMotion/player.js'
import { racerRigs } from '../../src/presentation/racerMotion/rig.js'

function area(points: Float32Array, a: number, b: number, c: number) {
  const ax = points[2 * a] ?? NaN
  const ay = points[2 * a + 1] ?? NaN
  return ((points[2 * b] ?? NaN) - ax) * ((points[2 * c + 1] ?? NaN) - ay)
    - ((points[2 * c] ?? NaN) - ax) * ((points[2 * b + 1] ?? NaN) - ay)
}

function minimumArea(points: Float32Array, indices: Uint32Array) {
  let min = Infinity
  for (let i = 0; i < indices.length; i += 3) {
    min = Math.min(min, area(points, indices[i] ?? -1, indices[i + 1] ?? -1, indices[i + 2] ?? -1))
  }
  return min
}

for (const [asset, rig] of Object.entries(racerRigs)) {
  test(`idle continues through a tap without restarting or sharing state: ${asset}`, () => {
    const idle = createRacerMotion(rig)
    const player = createRacerMotion(rig)
    const start = 895
    const buffer = player.sample(0)
    ok(buffer.every(Number.isFinite))
    const rest = buffer.slice()
    notDeepStrictEqual(player.sample(start), rest)
    deepStrictEqual(player.sample(6000), rest)
    const tap = start + 6000
    equal(player.tap(tap), true)
    deepStrictEqual(player.sample(tap), idle.sample(tap))
    equal(player.tap(tap + 100), false)
    notDeepStrictEqual(player.sample(tap + 200), idle.sample(tap + 200))
    equal(player.sample(tap + reactionMs), buffer)
    deepStrictEqual(buffer, idle.sample(tap + reactionMs))
    equal(player.tap(tap + reactionMs), true)
  })

  test(`positive winding through blink, recoil, laugh and recovery: ${asset}`, () => {
    const player = createRacerMotion(rig)
    ok(player.indices.length > 0)
    equal(player.indices.length % 3, 0)
    const tap = 1800
    player.tap(tap)
    for (const elapsed of [0, 100, 160, 220, 480, 1050, 1167, 1340, 1800, reactionMs]) {
      const points = player.sample(tap + elapsed)
      equal(points.length, player.uv.length)
      ok(minimumArea(points, player.indices) > 0, `Invalid triangle at ${elapsed} ms`)
    }
  })
}
