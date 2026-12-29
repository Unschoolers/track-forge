import { expect, it, onTestFinished, vi } from 'vitest'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawZoneCrowd } from '@/presentation/environments/zoneArtCrowd'
import { ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'
import { requireFixture } from '../fixtures/requireFixture'

interface DrawCall {
  readonly operation: 'translate' | 'rotate' | 'scale' | 'ellipse'
  readonly args: readonly number[]
}

const { canvasContext, calls } = vi.hoisted(() => {
  const calls: DrawCall[] = []
  const record = (operation: DrawCall['operation']) => (...args: number[]) => { calls.push({ operation, args }) }
  const noop = () => undefined
  const gradient = () => ({ addColorStop: noop })
  const canvasContext = {
    translate: record('translate'), rotate: record('rotate'), scale: record('scale'), ellipse: record('ellipse'),
    getTransform: () => ({ a: 1, b: 0 }), closePath: noop, save: noop, restore: noop, beginPath: noop, moveTo: noop, lineTo: noop, quadraticCurveTo: noop,
    fill: noop, stroke: noop, setLineDash: noop, createLinearGradient: gradient, createRadialGradient: gradient, globalAlpha: 1,
  }
  return { canvasContext, calls }
})

vi.mock('@/presentation/environments/meadowBitmapArt', () => ({ createArtCanvas: () => ({ context: canvasContext }) }))

function drawFanPoses(variant: number, frame: number) {
  calls.length = 0
  drawZoneCrowd(createArtCanvas(1).context, variant, frame, false)
  return calls.flatMap((call, index) => {
    const turn = calls[index + 1]
    const scale = calls[index + 2]
    if (call.operation !== 'translate' || turn?.operation !== 'rotate' || scale?.operation !== 'scale') return []
    const [x, y] = call.args
    // The feet are the first shapes painted in each fan's local coordinate space.
    const feet = calls.slice(index + 3, index + 7)
    return [{ x, y: requireFixture(y), turn: turn.args, scale: scale.args, feet }]
  })
}

it.each([0, 1, 2, 3])('keeps crowd %i jumping in place with fixed feet and staggered landings', variant => {
  vi.stubGlobal('Path2D', class {})
  onTestFinished(() => { vi.unstubAllGlobals() })
  expect(ZONE_ANIMATION_FRAMES).toBe(4)
  const poses = Array.from({ length: ZONE_ANIMATION_FRAMES }, (_, frame) => drawFanPoses(variant, frame))
  const start = requireFixture(poses[0])
  expect(start.length).toBeGreaterThan(2)
  expect(drawFanPoses(variant, ZONE_ANIMATION_FRAMES)).toEqual(start)

  const distinctJumps = new Set<string>()
  for (const [index, { y: _startY, ...stance }] of start.entries()) {
    expect(stance.feet).toHaveLength(4)
    expect(stance.feet.every(call => call.operation === 'ellipse')).toBe(true)
    const heights = poses.map(pose => {
      const { y, ...nextStance } = requireFixture(pose[index])
      expect(nextStance).toEqual(stance)
      return y
    })
    const ground = Math.max(...heights)
    const airborne = heights.map(height => height < ground)
    if (!airborne.some(Boolean)) continue
    expect(airborne.filter(Boolean)).toHaveLength(2)
    expect(new Set(heights).size).toBe(3)
    distinctJumps.add(airborne.join(','))
  }
  expect(distinctJumps.size).toBeGreaterThan(1)
})
