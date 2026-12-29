// @vitest-environment jsdom

import { createRequire } from 'node:module'
import { expect, it, vi } from 'vitest'
import { FRAME_RATE_LIMITS } from '@/application/ports/storage'
import { FramePacer } from '@/phaser/rendering/framePacer'
import type { VehicleShadow } from '@/phaser/rendering/vehicleRenderer'

vi.mock('phaser', () => ({ default: { Scene: class {}, WEBGL: 2, Loader: { File: class {} }, Core: { Events: { POST_RENDER: 'postrender' } } } }))
import { RaceScene } from '@/phaser/scenes/RaceScene'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'

it.each([
  ['normal', false, 1], ['nearby', false, 0], ['normal', true, 0],
] as const)('only queues a local race load for mode %s, editor=%s', (mode, editorTestDrive, jobs) => {
  const currentTrack = createStarterTrack(asTrackId('preload'), 0)
  const controller = { snapshot: () => ({ currentTrack, preferences: { graphicsQuality: 'medium' } }) }
  const setup = { mode, editorTestDrive, lighting: 'day' }
  const session = { snapshot: () => ({ setup }) }
  const scene = new RaceScene(controller as never, session as never, {} as never, { geometry: { get: () => ({}) } as never })
  const callbacks: (() => void)[] = []
  const load = { addFile: vi.fn(), image: vi.fn() }
  const textures = { exists: () => true, remove: vi.fn() }
  Object.assign(scene, {
    game: { textures, scale: { width: 320, height: 640 }, renderer: { type: 2 } },
    textures, load, lights: { disable: vi.fn() },
    events: { once: (event: string, callback: () => void) => { if (event === 'shutdown') callbacks.push(callback) }, off: vi.fn() },
  })
  scene.preload()
  expect(load.addFile).toHaveBeenCalledTimes(jobs)
  for (const callback of callbacks) callback()
  expect(textures.remove).toHaveBeenCalledWith('race-sun-normal-ground')
})

const vehicleShadows = {
  draw(_shadow: VehicleShadow, _raised: boolean): void {},
  endFrame(): void {},
}

it('uses the actual raw Phaser TimeStep delta after reset instead of its smoothed callback delta', () => {
  const require = createRequire(import.meta.url)
  const TimeStep = require(`${process.cwd()}/node_modules/phaser/src/core/TimeStep.js`)
  const loop = new TimeStep({}, {})
  const advance = vi.fn()
  const scene = { vehicleGraphics: {}, vehicleShadows, upperVehicleGraphics: {}, effectGraphics: {}, lowerRaceEffects: {}, upperRaceEffects: {}, snapshot: {}, controller: { snapshot: () => ({ preferences: { pedalMode: 'auto' } }) }, raceSession: { advance, snapshot: () => ({ state: null }) }, controls: { consumeBoostRequest: () => false, snapshot: () => ({}) }, game: { loop } }
  Object.setPrototypeOf(scene, RaceScene.prototype)
  loop.deltaHistory = Array(10).fill(loop._target)
  loop.resetDelta()
  let time = loop.lastTime
  loop.callback = (now: number, delta: number) => RaceScene.prototype.update.call(scene as never, now, delta)
  for (let i = 0; i < 120; i++) { time += 100; loop.step(time) }
  expect(advance).toHaveBeenCalledTimes(120)
  expect(advance.mock.calls.reduce((sum, [delta]) => sum + delta, 0)).toBeCloseTo(12, 8)
})

it('waits for the first submitted race frame and preserves visible local countdown cues across stalls', () => {
  const advance = vi.fn()
  const snapshot = vi.fn().mockReturnValue({ state: null })
  const once = vi.fn<(event: string, callback: () => void) => void>()
  const controller = { snapshot: () => ({ preferences: { pedalMode: 'auto' } }) }
  const controls = { consumeBoostRequest: () => false, snapshot: () => ({}) }
  const loop = { rawDelta: 4000 }
  const scene = new RaceScene(controller as never, { advance, snapshot } as never, controls as never, { geometry: {} as never })
  Object.assign(scene, { vehicleGraphics: {}, vehicleShadows, upperVehicleGraphics: {}, effectGraphics: {}, lowerRaceEffects: {}, upperRaceEffects: {}, snapshot: {}, game: { loop, events: { once } } })
  const update = (mode: string, phase: string, rawDelta: number) => {
    loop.rawDelta = rawDelta
    // The scene exits after advancing, so this test needs no renderer.
    snapshot.mockReturnValueOnce({ state: null })
      .mockReturnValueOnce({ state: { phase }, setup: { mode } })
    scene.update(0, 16)
  }

  update('normal', 'countdown', 4000)
  update('normal', 'countdown', 2000)
  expect(advance.mock.calls.map(([delta]) => delta)).toEqual([0, 0])
  expect(once).toHaveBeenCalledExactlyOnceWith('postrender', expect.any(Function))
  const onRender = once.mock.calls[0]?.[1]
  if (!onRender) throw new Error('Missing first render callback')
  onRender()
  update('normal', 'countdown', 4000)
  update('normal', 'countdown', 16)
  update('normal', 'running', 4000)
  update('nearby', 'countdown', 4000)
  expect(advance.mock.calls.map(([delta]) => delta)).toEqual([0, 0, 0.1, 0.016, 4, 4])
})

it.each(FRAME_RATE_LIMITS)('keeps identical raw simulation deltas and input samples with a %i FPS cap', limit => {
  const pacer = new FramePacer()
  const advance = vi.fn()
  const presentationState = vi.fn().mockReturnValue(null)
  const controls = { consumeBoostRequest: () => false, snapshot: vi.fn().mockReturnValue({ steering: 0.25, throttle: 1, braking: false }) }
  const controller = { snapshot: () => ({ preferences: { pedalMode: 'auto' } }) }
  const loop = { rawDelta: 1000 / 120 }
  const scene = new RaceScene(controller as never, {
    advance, snapshot: () => ({ state: null }), presentationState,
  } as never, controls as never, {
    geometry: {} as never,
    renderFrameSeconds: () => pacer.shouldRender(time, limit) ? 1 / limit : undefined,
  })
  Object.assign(scene, { vehicleGraphics: {}, vehicleShadows, upperVehicleGraphics: {}, effectGraphics: {}, lowerRaceEffects: {}, upperRaceEffects: {}, snapshot: {}, game: { loop } })
  let time = 0
  for (let frame = 0; frame < 120; frame++) {
    time = frame * 1000 / 120
    scene.update(time, 16)
  }
  expect(controls.snapshot).toHaveBeenCalledTimes(120)
  expect(advance).toHaveBeenCalledTimes(120)
  expect(advance.mock.calls).toEqual(Array.from({ length: 120 }, () =>
    [loop.rawDelta / 1000, { steering: 0.25, throttle: 1, braking: false }]))
  expect(presentationState).toHaveBeenCalledTimes(limit)
})
