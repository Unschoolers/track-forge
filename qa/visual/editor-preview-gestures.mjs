import { contact, releaseTouches, touch } from '../browser/touch.mjs'

const STEPS_PER_HALF = 24
const ROAD_DOCK_COMPACT_HEIGHT = 700
const DRAW_CONTACT_ID = 1

// The horizontal endpoints keep pointer-down outside the editor controls.
const PORTRAIT = { width: 390, height: 844, x: 195, y: 469, radiusX: 130, radiusY: 186 }
const LANDSCAPE = { width: 844, height: 390, x: 405, y: 198, radiusX: 216, radiusY: 59 }
const DESKTOP = { width: 1920, height: 1080, x: 960, y: 540, radiusX: 500, radiusY: 300 }

export function circuitStrokes({ width, height }) {
  const layout = height <= ROAD_DOCK_COMPACT_HEIGHT ? LANDSCAPE : DESKTOP
  const circuit = width < height ? PORTRAIT : layout
  const scaleX = width / circuit.width
  const scaleY = height / circuit.height
  return [0, 1].map(half => Array.from({ length: STEPS_PER_HALF + 1 }, (_, step) => {
    const angle = Math.PI * (half + step / STEPS_PER_HALF)
    return {
      x: Math.round((circuit.x + circuit.radiusX * Math.cos(angle)) * scaleX),
      y: Math.round((circuit.y + circuit.radiusY * Math.sin(angle)) * scaleY),
    }
  }))
}

async function drawTouchStroke(page, start, moves, whileHeld) {
  const session = await page.context().newCDPSession(page)
  try {
    await touch(session, 'touchStart', [contact(DRAW_CONTACT_ID, start.x, start.y)])
    for (const { x, y } of moves) {
      await touch(session, 'touchMove', [contact(DRAW_CONTACT_ID, x, y)])
    }
    await whileHeld?.()
  } finally {
    try {
      await releaseTouches(session)
    } finally {
      await session.detach()
    }
  }
}

export async function drawStroke(page, input, points, whileHeld) {
  const [start, ...moves] = points
  if (!start) return
  if (input === 'touch') return drawTouchStroke(page, start, moves, whileHeld)
  await page.mouse.move(start.x, start.y)
  await page.mouse.down()
  try {
    for (const { x, y } of moves) await page.mouse.move(x, y)
    await whileHeld?.()
  } finally {
    await page.mouse.up()
  }
}

export async function tapCanvas(page, input, point) {
  await drawStroke(page, input, [point])
}
