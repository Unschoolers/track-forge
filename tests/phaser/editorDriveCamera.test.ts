import { expect, it } from 'vitest'
import { driveMarkerScale } from '@/presentation/editorDriveScale'
import { allowDriveApproach, driveApproach } from '@/phaser/camera/editorDriveCamera'

it.each([-3.25, -.4, 0, Math.PI * 1.5])('approaches a dropped car continuously on the short arc at %f', rotation => {
  const editor = { x: 100, y: 0, zoom: .62 }
  const player = { x: -163, y: 100 }
  const target = { x: -159, y: 158, zoom: 1.21 }
  const frames = Array.from({ length: 61 }, (_, i) => driveApproach(editor, player, target, rotation, i / 60))
  expect(frames[0]?.zoom).toBe(editor.zoom)
  expect(frames[0]?.x).toBeCloseTo(editor.x)
  expect(frames[0]?.y).toBeCloseTo(editor.y)
  for (let i = 1; i < frames.length; i++) {
    const previous = frames[i - 1]
    const frame = frames[i]
    if (!previous || !frame) throw new Error('Missing approach frame')
    expect(frame.zoom).toBeGreaterThanOrEqual(previous.zoom)
    expect(Math.abs(frame.rotation - previous.rotation)).toBeLessThan(.1)
    const dx = player.x - frame.x
    const dy = player.y - frame.y
    expect(Math.hypot(dx, dy) * frame.zoom).toBeLessThan(180)
  }
  const last = frames.at(-1)
  expect(last?.zoom).toBeCloseTo(target.zoom)
  expect(last?.x).toBeCloseTo(target.x)
  expect(last?.y).toBeCloseTo(target.y)
  expect(Math.cos(last?.rotation ?? NaN)).toBeCloseTo(Math.cos(rotation))
  expect(Math.sin(last?.rotation ?? NaN)).toBeCloseTo(Math.sin(rotation))
})

it.each([.2, .58, .8, 1, 2, 2.7])('keeps a selected car directly under the release position at %fx editor zoom', zoom => {
  const editor = { x: -190, y: 26, zoom }
  const player = { x: -105, y: 80 }
  const view = driveApproach(editor, player, { x: 0, y: 0, zoom: 1.22 }, Math.PI, 0)
  const { car, ring } = driveMarkerScale(zoom)
  expect(ring).toBeGreaterThanOrEqual(1)
  expect(car * ring).toBeCloseTo(view.zoom)
  expect(view.rotation).toBe(0)
  expect((player.x - view.x) * view.zoom).toBeCloseTo((player.x - editor.x) * zoom)
  expect((player.y - view.y) * view.zoom).toBeCloseTo((player.y - editor.y) * zoom)
})

it('respects all three motion preferences', () => {
  const preferences = { dynamicZoomEnabled: true, comfortCameraEnabled: false }
  expect(allowDriveApproach(preferences, false)).toBe(true)
  expect(allowDriveApproach({ ...preferences, dynamicZoomEnabled: false }, false)).toBe(false)
  expect(allowDriveApproach({ ...preferences, comfortCameraEnabled: true }, false)).toBe(false)
  expect(allowDriveApproach(preferences, true)).toBe(false)
})
