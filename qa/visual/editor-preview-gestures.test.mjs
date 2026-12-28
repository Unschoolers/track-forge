import assert from 'node:assert/strict'
import { test } from 'node:test'
import { circuitStrokes, drawStroke, tapCanvas } from './editor-preview-gestures.mjs'

const layouts = [
  { name: 'portrait', width: 390, height: 844, left: 65, right: 325, centerX: 195, centerY: 469, top: 283, bottom: 655 },
  { name: 'landscape', width: 844, height: 390, left: 189, right: 621, centerX: 405, centerY: 198, top: 139, bottom: 257 },
  { name: 'desktop', width: 1920, height: 1080, left: 460, right: 1460, centerX: 960, centerY: 540, top: 240, bottom: 840 },
]

for (const { name, width, height, left, right, centerX, centerY, top, bottom } of layouts) {
  test(`draws a closed circuit in two smooth ${name} strokes`, () => {
    const [lower, upper] = circuitStrokes({ width, height })
    assert.equal(lower.length, 25)
    assert.equal(upper.length, 25)
    assert.deepEqual(lower[0], { x: right, y: centerY })
    assert.deepEqual(lower.at(-1), { x: left, y: centerY })
    assert.deepEqual(upper[0], lower.at(-1))
    assert.deepEqual(upper.at(-1), lower[0])
    assert.deepEqual(lower[12], { x: centerX, y: bottom })
    assert.deepEqual(upper[12], { x: centerX, y: top })

    for (const stroke of [lower, upper]) {
      for (const [index, point] of stroke.entries()) {
        assert.ok(Number.isInteger(point.x) && point.x >= left && point.x <= right)
        assert.ok(Number.isInteger(point.y) && point.y >= top && point.y <= bottom)
        if (index === 0) continue
        const previous = stroke[index - 1]
        const xStep = (point.x - previous.x) / (right - left)
        const yStep = (point.y - previous.y) / (bottom - top)
        assert.ok(Math.hypot(xStep, yStep) > .055 && Math.hypot(xStep, yStep) < .075)
      }
    }
  })
}

test('touch stroke ends the CDP contact and detaches after a failed move', async () => {
  const types = []
  const session = {
    async send(method, { type, touchPoints }) {
      assert.equal(method, 'Input.dispatchTouchEvent')
      assert.deepEqual(touchPoints.map(point => point.id), type === 'touchEnd' ? [] : [1])
      types.push(type)
      if (type === 'touchMove') throw new Error('move failed')
    },
    async detach() { types.push('detach') },
  }
  const page = { context: () => ({ newCDPSession: async () => session }) }
  await assert.rejects(drawStroke(page, 'touch', [{ x: 10, y: 20 }, { x: 30, y: 40 }]), /move failed/)
  assert.deepEqual(types, ['touchStart', 'touchMove', 'touchEnd', 'detach'])
})

test('touch releases a held drag after capturing its preview', async () => {
  const steps = []
  const session = {
    async send(_method, { type }) { steps.push(type) },
    async detach() { steps.push('detach') },
  }
  const page = { context: () => ({ newCDPSession: async () => session }) }
  await drawStroke(page, 'touch', [{ x: 10, y: 20 }, { x: 30, y: 40 }], () => { steps.push('preview') })
  assert.deepEqual(steps, ['touchStart', 'touchMove', 'preview', 'touchEnd', 'detach'])
})

test('mouse tap moves to the prop before pressing and releasing', async () => {
  const actions = []
  const page = { mouse: {
    async move(x, y) { actions.push([x, y]) },
    async down() { actions.push('down') },
    async up() { actions.push('up') },
  } }
  await tapCanvas(page, 'mouse', { x: 20, y: 40 })
  assert.deepEqual(actions, [[20, 40], 'down', 'up'])
})
