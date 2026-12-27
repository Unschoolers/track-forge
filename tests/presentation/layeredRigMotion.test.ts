import { expect, test } from 'vitest'
import type { LayeredRigLayer, LayeredRigManifest } from '../../src/presentation/racerMotion/layeredRigFormat.js'
import { createLayeredRigMotion, LAYERED_RIG_REACTION_MS } from '../../src/presentation/racerMotion/layeredRigMotion.js'
import { setChestMotion } from '../../src/presentation/racerMotion/layeredRigEditing.js'

const base: LayeredRigLayer = {
  id: 'base', image: 'layers/base.png', parent: null,
  x: 0, y: 0, width: 100, height: 100,
  pivot: { x: 50, y: 50 }, joints: [],
  mesh: {
    vertices: [[0, 0], [1, 0], [1, 1], [0, 1], [.5, .5]],
    triangles: [[0, 1, 4], [1, 2, 4], [2, 3, 4], [3, 0, 4]],
  },
  animation: { idleDegrees: 8, tapDegrees: 10 },
}

function manifest(layers: readonly LayeredRigLayer[]): LayeredRigManifest {
  return {
    format: 'wheeligans-wheelrig', version: 1,
    source: { key: 'src/assets/test.png', sha256: '0'.repeat(64), image: 'original.png', width: 100, height: 100 },
    layers,
  }
}

const head: LayeredRigLayer = {
  ...base, id: 'head', image: 'layers/head.png', parent: 'base',
  x: 10, y: 10, width: 40, height: 40,
  pivot: { x: 30, y: 30 }, joints: [{ id: 'eye', x: 30, y: 30 }],
  animation: { idleDegrees: 0, tapDegrees: 0 },
}

test('child positions inherit the parent rotation in source coordinates', () => {
  const motion = createLayeredRigMotion(manifest([base, head]))
  const rest = motion.rest().map(frame => frame.positions.slice())
  expect(motion.sample(0).map(frame => frame.positions)).toEqual(rest)
  const frames = motion.sample(1300)
  const child = frames[1]?.positions
  if (!child) throw new Error('Head frame missing.')
  const theta = 8 * Math.PI / 180
  const expectedX = .5 - .4 * Math.cos(theta) + .4 * Math.sin(theta)
  const expectedY = .5 - .4 * Math.sin(theta) - .4 * Math.cos(theta)
  expect(child[0]).toBeCloseTo(expectedX, 6)
  expect(child[1]).toBeCloseTo(expectedY, 6)
  expect(motion.rest().map(frame => frame.positions)).toEqual(rest)
})

test('editing mesh geometry moves the sprite vertices without changing texture coordinates', () => {
  const edited: LayeredRigLayer = {
    ...head,
    mesh: { ...head.mesh, positions: [[0, 0], [1, 0], [1, 1], [0, 1], [.6, .6]] },
  }
  const original = createLayeredRigMotion(manifest([base, head])).rest()[1]
  const moved = createLayeredRigMotion(manifest([base, edited])).rest()[1]
  if (!original || !moved) throw new Error('Head frame missing.')
  expect(moved.uv).toEqual(original.uv)
  expect(moved.indices).toEqual(original.indices)
  expect(moved.positions).not.toEqual(original.positions)
  expect(moved.positions.slice(0, 8)).toEqual(original.positions.slice(0, 8))
})

test('local joint placement affects only nearby vertices, while the head stays rigid', () => {
  const noJoints = { ...base, id: 'torso' }
  const withJoint = { ...noJoints, joints: [{ id: 'chest', x: 50, y: 50 }] }
  const near = createLayeredRigMotion(manifest([withJoint])).sample(1300)[0]
  const rigid = createLayeredRigMotion(manifest([noJoints])).sample(1300)[0]
  const far = createLayeredRigMotion(manifest([{ ...withJoint, joints: [{ id: 'chest', x: -100, y: -100 }] }])).sample(1300)[0]
  if (!near || !rigid || !far) throw new Error('Torso frame missing.')
  expect(near.positions).not.toEqual(rigid.positions)
  expect(near.positions.slice(0, 8)).toEqual(rigid.positions.slice(0, 8))
  expect(far.positions).toEqual(rigid.positions)
  const face = createLayeredRigMotion(manifest([{ ...withJoint, id: 'head' }])).sample(1300)[0]
  expect(face?.positions).toEqual(rigid.positions)
})

test('tap adds transient motion without restarting idle or replacing frame buffers', () => {
  const motion = createLayeredRigMotion(manifest([base, head]))
  const idle = createLayeredRigMotion(manifest([base, head]))
  const tap = 895
  const frames = motion.sample(tap, tap)
  expect(frames).toEqual(idle.sample(tap))
  const active = motion.sample(tap + 200, tap)
  expect(active).toBe(frames)
  expect(active).not.toEqual(idle.sample(tap + 200))
  expect(motion.sample(tap + LAYERED_RIG_REACTION_MS, tap)).toEqual(idle.sample(tap + LAYERED_RIG_REACTION_MS))
})

function firstPositions(frames: ReturnType<ReturnType<typeof createLayeredRigMotion>['sample']>) {
  const frame = frames[0]
  if (!frame) throw new Error('Mesh frame missing.')
  return frame.positions
}

test('chest joints animate independently while the torso layer has zero motion', () => {
  const torso: LayeredRigLayer = {
    ...base, id: 'torso',
    joints: [{ id: 'LB', x: 25, y: 50 }, { id: 'rightChest', x: 75, y: 50 }],
    mesh: {
      vertices: [[0, 0], [1, 0], [1, 1], [0, 1], [.25, .5], [.75, .5]],
      triangles: [[0, 1, 4], [0, 4, 3], [3, 4, 2], [4, 1, 5], [5, 1, 2], [4, 5, 2]],
    },
    animation: { idleDegrees: 0, tapDegrees: 0 },
  }
  const initial = manifest([torso])
  const motion = createLayeredRigMotion(initial)
  const silent = setChestMotion(setChestMotion(initial, torso.id, 'LB', 'idle', 0), torso.id, 'LB', 'tap', 0)
  const leftMuted = createLayeredRigMotion(silent)
  const idle = firstPositions(motion.sample(1430)).slice()
  const tap = firstPositions(motion.sample(400, 0)).slice()
  const muted = firstPositions(leftMuted.sample(400, 0))
  expect(idle[9]).toBeGreaterThan(.53)
  expect(tap[9]).toBeGreaterThan(.55)
  expect(muted[9]).toBe(.5)
  expect(tap[11]).toBe(muted[11])
  expect(tap[11]).toBeGreaterThan(.55)
  expect(tap.slice(0, 8)).toEqual(new Float32Array([0, 0, 1, 0, 1, 1, 0, 1]))
  const afterTap = firstPositions(motion.sample(LAYERED_RIG_REACTION_MS, 0)).slice()
  expect(afterTap).toEqual(firstPositions(motion.sample(LAYERED_RIG_REACTION_MS)))
})

function triangleArea(points: Float32Array, a: number, b: number, c: number) {
  const ax = points[2 * a] ?? NaN, ay = points[2 * a + 1] ?? NaN
  return ((points[2 * b] ?? NaN) - ax) * ((points[2 * c + 1] ?? NaN) - ay)
    - ((points[2 * c] ?? NaN) - ax) * ((points[2 * b + 1] ?? NaN) - ay)
}

test('high motion intensity preserves winding of thin edited mesh triangles', () => {
  const thin: LayeredRigLayer = {
    ...base, id: 'torso',
    joints: [{ id: 'LB', x: 50, y: 0, motion: { idle: 100, tap: 100 } }, { id: 'RB', x: 75, y: 25 }],
    mesh: { ...base.mesh, positions: [[0, 0], [1, 0], [1, 1], [0, 1], [.5, .0001]] },
    animation: { idleDegrees: 15, tapDegrees: 30 },
  }
  const player = createLayeredRigMotion(manifest([thin]))
  for (let time = 0; time <= 5200; time += 50) {
    const frame = player.sample(time, 1000)[0]
    if (!frame) throw new Error('Torso frame missing.')
    for (const [a, b, c] of thin.mesh.triangles) expect(triangleArea(frame.positions, a, b, c)).toBeGreaterThan(0)
  }
})
