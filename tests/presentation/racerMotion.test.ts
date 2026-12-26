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

const red = racerRigs['src/assets/avatars/s1-red.webp']

test('disabled and omitted chest anchors preserve the original motion exactly', () => {
  const { chest: _chest, ...legacy } = red
  const neutral = createRacerMotion(legacy)
  const disabled = createRacerMotion({ ...legacy, chest: [] })
  const zeroStrength = createRacerMotion({ ...legacy, chest: [[140, 150, 50, 0], [280, 150, 50, 0]] })
  for (const player of [neutral, disabled, zeroStrength]) player.tap(1800)
  for (const time of [0, 800, 1800, 1960, 2100, 4200]) {
    const expected = neutral.sample(time)
    deepStrictEqual(disabled.sample(time), expected)
    deepStrictEqual(zeroStrength.sample(time), expected)
  }
})

test('each chest anchor changes only vertices inside its own radius', () => {
  const neutral = createRacerMotion({ ...red, chest: [] })
  const left = createRacerMotion({ ...red, chest: [[140, 161, 25, 1], [280, 161, 25, 0]] })
  const right = createRacerMotion({ ...red, chest: [[140, 161, 25, 0], [280, 161, 25, 1]] })
  for (const player of [neutral, left, right]) player.tap(1800)
  for (const time of [450, 2020]) {
    const baseline = neutral.sample(time)
    const leftPoints = left.sample(time)
    const rightPoints = right.sample(time)
    let changedLeft = 0, changedRight = 0
    for (let i = 0; i < baseline.length; i += 2) {
      const x = (neutral.uv[i] ?? NaN) * 420
      const y = (neutral.uv[i + 1] ?? NaN) * 560
      const leftChanged = baseline[i] !== leftPoints[i] || baseline[i + 1] !== leftPoints[i + 1]
      const rightChanged = baseline[i] !== rightPoints[i] || baseline[i + 1] !== rightPoints[i + 1]
      if (leftChanged) {
        ok(Math.hypot(x - 140, y - 161) < 25.0001)
        changedLeft++
      }
      if (rightChanged) {
        ok(Math.hypot(x - 280, y - 161) < 25.0001)
        changedRight++
      }
    }
    ok(changedLeft > 0 && changedRight > 0)
  }
})

test('chest motion stops at the neck and hips, even when a radius extends beyond the torso', () => {
  const neutral = createRacerMotion({ ...red, chest: [] })
  const player = createRacerMotion({ ...red, chest: [[210, 89, 50, 1], [210, 224, 50, 1]] })
  neutral.tap(1800)
  player.tap(1800)
  const baseline = neutral.sample(2020)
  const actual = player.sample(2020)
  for (let i = 0; i < neutral.uv.length; i += 2) {
    const y = (neutral.uv[i + 1] ?? NaN) * 560
    if (y >= red.neck[1] && y <= red.hip[1]) continue
    equal(actual[i], baseline[i])
    equal(actual[i + 1], baseline[i + 1])
  }
  notDeepStrictEqual(actual, baseline)
})

for (const [asset, rig] of Object.entries(racerRigs)) {
  test(`chest anchors at maximum strength and radius retain positive winding and seamless idle: ${asset}`, () => {
    const maximum = {
      ...rig,
      chest: rig.chest.map(([x, y]) => [x, y, 50, 1] as const),
    }
    const player = createRacerMotion(maximum)
    const idle = createRacerMotion(maximum)
    const tap = 1800
    equal(player.tap(tap), true)
    deepStrictEqual(player.sample(tap), idle.sample(tap))
    for (let elapsed = 0; elapsed < reactionMs; elapsed += 35) {
      const points = player.sample(tap + elapsed)
      ok(points.every(Number.isFinite))
      ok(minimumArea(points, player.indices) > 0, `Invalid triangle at ${elapsed} ms`)
    }
    deepStrictEqual(player.sample(tap + reactionMs), idle.sample(tap + reactionMs))
    deepStrictEqual(player.sample(5670), idle.sample(5670))
  })
}
