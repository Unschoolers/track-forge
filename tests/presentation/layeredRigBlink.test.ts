import { expect, test, vi } from 'vitest'
import type { LayeredRigLayer, LayeredRigManifest } from '../../src/presentation/racerMotion/layeredRigFormat.js'
import { layeredRigBlinkAmount, prepareLayeredRigBlink } from '../../src/presentation/racerMotion/layeredRigBlink.js'
import { createLayeredRigMotion, type LayeredRigMeshFrame } from '../../src/presentation/racerMotion/layeredRigMotion.js'
import { createLayeredBlinkUniforms } from '../../src/presentation/racerMotion/layeredRigBlinkShader.js'

const face: LayeredRigLayer = {
  id: 'head', image: 'layers/head.png', parent: 'base',
  x: 20, y: 10, width: 80, height: 80,
  pivot: { x: 60, y: 75 },
  joints: [
    { id: 'LE', x: 42, y: 38 },
    { id: 'RE', x: 74, y: 46 },
    { id: 'mouth', x: 60, y: 63 },
  ],
  mesh: {
    vertices: [[0, 0], [1, 0], [1, 1], [0, 1]],
    triangles: [[0, 1, 2], [0, 2, 3]],
  },
  animation: { idleDegrees: 0, tapDegrees: 0 },
}

test.each([['LE', 'RE'], ['leftEye', 'rightEye']])('existing %s/%s landmarks locate the blink in texture space', (leftId, rightId) => {
  const layer = { ...face, joints: [
    { id: rightId, x: 74, y: 46 },
    { id: 'mouth', x: 60, y: 63 },
    { id: leftId, x: 42, y: 38 },
  ] }
  const snapshot = structuredClone(layer)
  const blink = prepareLayeredRigBlink(layer)
  if (!blink) throw new Error('Eye landmarks should be recognized.')
  expect(layer).toEqual(snapshot)
  expect(blink.width).toBe(80)
  expect(blink.height).toBe(80)
  expect(blink.eyes).toHaveLength(2)
  const [left, right] = [...blink.eyes].sort((a, b) => a.x - b.x)
  expect(left?.x).toBeCloseTo(22)
  expect(left?.y).toBeCloseTo(28)
  expect(right?.x).toBeCloseTo(54)
  expect(right?.y).toBeCloseTo(36)
  for (const eye of blink.eyes) {
    expect(eye.angle).toBeCloseTo(Math.atan2(8, 32))
    expect(eye.halfHeight).toBeGreaterThan(0)
    expect(eye.halfWidth).toBeGreaterThan(eye.halfHeight)
    expect(eye.halfWidth).toBeLessThan(40)
  }
})

test('edited vertex positions map a source-space joint back to the original texture', () => {
  const edited: LayeredRigLayer = {
    ...face,
    mesh: { ...face.mesh, positions: [[.1, .05], [1.1, .05], [1.1, 1.05], [.1, 1.05]] },
  }
  const blink = prepareLayeredRigBlink(edited)
  if (!blink) throw new Error('Edited face landmarks should be recognized.')
  const [left, right] = [...blink.eyes].sort((a, b) => a.x - b.x)
  expect(left?.x).toBeCloseTo(14)
  expect(left?.y).toBeCloseTo(24)
  expect(right?.x).toBeCloseTo(46)
  expect(right?.y).toBeCloseTo(32)
})

test('moving a complete layer and its landmarks keeps the blink aligned with the same texture pixels', () => {
  const moved: LayeredRigLayer = {
    ...face, x: face.x + 12, y: face.y - 4,
    pivot: { x: face.pivot.x + 12, y: face.pivot.y - 4 },
    joints: face.joints.map(joint => ({ ...joint, x: joint.x + 12, y: joint.y - 4 })),
  }
  expect(prepareLayeredRigBlink(moved)).toEqual(prepareLayeredRigBlink(face))
})

test.each(['E', 'eye', 'singleEye', 'LE', 'rightEye', 'left-eye', 'RIGHT_EYE'])('single visible eye marker %s works without a second landmark', id => {
  const blink = prepareLayeredRigBlink({ ...face, joints: [{ id, x: 60, y: 45 }] })
  if (!blink) throw new Error('Single eye landmark should be recognized.')
  expect(blink.eyes).toHaveLength(1)
  const eye = blink.eyes[0]
  expect(eye?.x).toBeCloseTo(40)
  expect(eye?.y).toBeCloseTo(35)
  expect(eye?.angle).toBe(0)
  expect(eye?.halfHeight).toBeGreaterThan(0)
  expect(eye?.halfWidth).toBeGreaterThan(eye?.halfHeight ?? 0)
})

test('blink regions stay within texture bounds and do not overlap in a tilted pair', () => {
  const blink = prepareLayeredRigBlink({
    ...face,
    joints: [{ id: 'LE', x: 26, y: 18 }, { id: 'RE', x: 92, y: 76 }],
  })
  if (!blink) throw new Error('Eye landmarks should be recognized.')
  const [left, right] = [...blink.eyes].sort((a, b) => a.x - b.x)
  if (!left || !right) throw new Error('Expected both bounded eye regions.')
  for (const eye of blink.eyes) {
    const xExtent = Math.hypot(eye.halfWidth * Math.cos(eye.angle), eye.halfHeight * Math.sin(eye.angle))
    const yExtent = Math.hypot(eye.halfWidth * Math.sin(eye.angle), eye.halfHeight * Math.cos(eye.angle))
    expect(eye.x - xExtent).toBeGreaterThanOrEqual(0)
    expect(eye.y - yExtent).toBeGreaterThanOrEqual(0)
    expect(eye.x + xExtent).toBeLessThanOrEqual(blink.width)
    expect(eye.y + yExtent).toBeLessThanOrEqual(blink.height)
  }
  expect(left.halfWidth + right.halfWidth).toBeLessThan(Math.hypot(right.x - left.x, right.y - left.y))
})

test('ignores faces without eye landmarks, misplaced eyes, and eye labels on non-face layers', () => {
  expect(prepareLayeredRigBlink({ ...face, joints: [{ id: 'mouth', x: 60, y: 63 }] })).toBeUndefined()
  expect(prepareLayeredRigBlink({ ...face, joints: [{ id: 'E', x: -20, y: -20 }] })).toBeUndefined()
  expect(prepareLayeredRigBlink({ ...face, id: 'torso' })).toBeUndefined()
})

test('idle blink opens, closes, and opens again without permanent deformation', () => {
  expect(layeredRigBlinkAmount(0)).toBe(0)
  expect(layeredRigBlinkAmount(895)).toBeGreaterThan(.7)
  expect(layeredRigBlinkAmount(1150)).toBe(0)
  expect(layeredRigBlinkAmount(4800)).toBeGreaterThan(.7)
  expect(layeredRigBlinkAmount(5200)).toBe(0)
  expect(layeredRigBlinkAmount(6895)).toBeGreaterThan(.7)
  expect(layeredRigBlinkAmount(7150)).toBe(0)
})

test('a tap triggers a blink and then returns to the current idle phase', () => {
  const tap = 1900
  expect(layeredRigBlinkAmount(tap - 50, tap)).toBe(layeredRigBlinkAmount(tap - 50))
  expect(layeredRigBlinkAmount(tap, tap)).toBe(layeredRigBlinkAmount(tap))
  expect(layeredRigBlinkAmount(tap + 160)).toBe(0)
  expect(layeredRigBlinkAmount(tap + 160, tap)).toBeGreaterThan(.7)
  expect(layeredRigBlinkAmount(tap + 2400, tap)).toBe(layeredRigBlinkAmount(tap + 2400))
})

test('overlapping idle and tap blinks keep the animation factor within bounds', () => {
  for (let elapsed = 0; elapsed <= 12_000; elapsed += 25) {
    const amount = layeredRigBlinkAmount(elapsed, 735)
    expect(amount).toBeGreaterThanOrEqual(0)
    expect(amount).toBeLessThanOrEqual(1)
  }
})

test('shared layered motion exposes a blink only for the face, without modifying the manifest or mesh', () => {
  const base: LayeredRigLayer = { ...face, id: 'base', image: 'layers/base.png', parent: null, joints: [] }
  const torso: LayeredRigLayer = { ...face, id: 'torso', image: 'layers/torso.png', parent: 'base' }
  const manifest: LayeredRigManifest = {
    format: 'wheeligans-wheelrig', version: 1,
    source: { key: 'src/assets/test.png', sha256: '0'.repeat(64), image: 'original.png', width: 128, height: 128 },
    layers: [base, face, torso],
  }
  const original = structuredClone(manifest)
  const motion = createLayeredRigMotion(manifest)
  const [baseFrame, headFrame, torsoFrame] = motion.rest()
  if (!baseFrame || !headFrame || !torsoFrame) throw new Error('Missing mesh frames.')
  const positions = headFrame.positions.slice()
  const uv = headFrame.uv.slice()
  const indices = headFrame.indices.slice()
  expect(headFrame.blink?.eyes).toHaveLength(2)
  expect(headFrame.blinkAmount).toBe(0)
  expect(baseFrame.blink).toBeUndefined()
  expect(torsoFrame.blink).toBeUndefined()
  expect(motion.sample(895)[1]).toBe(headFrame)
  expect(headFrame.blinkAmount).toBeGreaterThan(.7)
  expect(headFrame.positions).toEqual(positions)
  expect(headFrame.uv).toEqual(uv)
  expect(headFrame.indices).toEqual(indices)
  expect(manifest).toEqual(original)
  motion.rest()
  expect(headFrame.blinkAmount).toBe(0)
  expect(headFrame.positions).toEqual(positions)
})

test('shared shader clears the unused eye and disables blinking for a non-face draw', () => {
  const gl = {
    getUniformLocation: vi.fn((_program: WebGLProgram, name: string) => ({ name })),
    uniform1f: vi.fn(),
    uniform2f: vi.fn(),
    uniform4f: vi.fn(),
  }
  const upload = createLayeredBlinkUniforms(gl, {})
  const pair = prepareLayeredRigBlink(face)
  const single = prepareLayeredRigBlink({ ...face, joints: [{ id: 'E', x: 60, y: 45 }] })
  const right = pair?.eyes[1]
  if (!pair || !single || !right) throw new Error('Blink descriptors are missing.')
  const base: LayeredRigMeshFrame = {
    id: 'torso', uv: new Float32Array(), indices: new Uint32Array(), positions: new Float32Array(),
  }
  upload({ ...base, id: 'head', blink: pair, blinkAmount: 1 })
  expect(gl.uniform1f).toHaveBeenLastCalledWith({ name: 'u_blink' }, 1)
  expect(gl.uniform4f).toHaveBeenCalledWith({ name: 'u_eye1' }, right.x, right.y, right.halfWidth, right.halfHeight)
  gl.uniform4f.mockClear()
  upload({ ...base, id: 'head', blink: single, blinkAmount: 1 })
  expect(gl.uniform4f).toHaveBeenCalledWith({ name: 'u_eye1' }, 0, 0, 0, 0)
  upload(base)
  expect(gl.uniform1f).toHaveBeenLastCalledWith({ name: 'u_blink' }, 0)
})
