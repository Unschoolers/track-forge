import assert from 'node:assert/strict'
import { test } from 'node:test'
import { steeringFor, targetReached } from './race-preview-capture.mjs'

const points = Array.from({ length: 100 }, (_, index) => ({ x: index * 6, y: 0, distance: index * 6 }))
const route = { points, totalLength: 600, closed: true, start: { distance: 0, reversed: false } }
const player = { lap: 0, pathIndex: 20, x: 120, y: 0, angle: 0, speed: 150 }
const running = { phase: 'running', elapsed: 5, player }

test('live driving steers and brakes according to travel direction', () => {
  assert.deepEqual(steeringFor(running, route), { steer: 0, brake: false })
  const approachingBend = { ...running, player: { ...player, angle: Math.PI / 2 } }
  assert.deepEqual(steeringFor(approachingBend, route), { steer: -1, brake: true })
  const reversed = { ...route, start: { ...route.start, reversed: true } }
  assert.deepEqual(steeringFor(running, reversed), { steer: 1, brake: true })
  assert.deepEqual(steeringFor({ phase: 'countdown' }, route), { steer: 0, brake: false })
})

test('timed and matching route targets exclude early or wrong-lap samples', () => {
  assert.equal(targetReached(running, route, { seconds: 5 }), true)
  assert.equal(targetReached(running, route, { seconds: 6 }), false)
  assert.equal(targetReached(running, route, { index: 20, lap: 0, distance: 120 }), true)
  assert.equal(targetReached(running, route, { index: 20, lap: 1, distance: 120 }), false)
  assert.equal(targetReached(running, route, { index: 25, lap: 0, distance: 150 }), false)
  const offRoute = { ...running, player: { ...player, y: 200 } }
  assert.equal(targetReached(offRoute, route, { index: 20, lap: 0, distance: 120 }), false)
})

test('grid cars behind the gate do not look like completed laps', () => {
  const beforeGate = { ...running, elapsed: .2, player: { ...player, x: 570, pathIndex: 95 } }
  assert.equal(targetReached(beforeGate, route, { lap: 0, distance: 510 }), false)
  assert.equal(targetReached({ ...beforeGate, elapsed: 10 }, route, { lap: 0, distance: 510 }), true)
})
