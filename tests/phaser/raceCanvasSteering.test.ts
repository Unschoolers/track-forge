// @vitest-environment jsdom

import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('phaser', () => ({
  default: {
    WEBGL: 2,
    Scene: class {},
    BlendModes: { ADD: 1 },
    Scenes: { Events: { SHUTDOWN: 'shutdown' } },
  },
}))
vi.mock(import('@/phaser/rendering/bridgeRenderer'), async importOriginal => ({
  ...await importOriginal(),
  buildBridgePresentation: () => [],
  bridgeRenderPasses: () => ({ underlay: [], rampApproach: [], deck: [], walls: [] }),
  chunkBridgePrimitives: () => [],
  getBridgeDeckOcclusion: () => () => false,
  renderBridgeDeck: vi.fn(),
  renderBridgeSideWalls: vi.fn(),
  renderBridgeUnderlay: vi.fn(),
}))
vi.mock('@/phaser/rendering/nightRenderer', () => ({ createLampLayers: () => [] }))
vi.mock('@/phaser/rendering/trackRenderer', () => ({
  renderRaceTrackGeometryBase: vi.fn(), renderTrackGeometryStructureUnderlay: vi.fn(),
}))
vi.mock('@/phaser/rendering/lampPostRenderer', () => ({ buildLampPosts: () => [], renderLampPosts: vi.fn() }))
vi.mock('@/phaser/rendering/treeRenderer', () => ({ renderTrees: vi.fn() }))
vi.mock('@/phaser/rendering/terrainRenderer', () => ({ buildTerrainPresentation: vi.fn(() => []), renderTerrainPrimitives: vi.fn() }))
vi.mock('@/phaser/rendering/environmentRenderer', () => ({ GroundTextureRenderer: class { render() {} destroy() {} } }))
vi.mock('@/phaser/rendering/sceneryRenderer', () => ({ SceneryRenderer: class { render() {} destroy() {} } }))
vi.mock('@/phaser/rendering/zoneSceneLayer', () => ({ raceZones: vi.fn() }))
const { reserveShadows } = vi.hoisted(() => ({ reserveShadows: vi.fn() }))
vi.mock('@/phaser/rendering/vehicleShadowRenderer', () => ({
  VehicleShadowRenderer: class {
    reserveVehicles = reserveShadows
    draw() {}
    endFrame() {}
    destroy() {}
  },
}))

import type { AppOverlay } from '@/application/appState'
import { DEFAULT_BINDINGS } from '@/application/controls/driverBindings'
import { RaceInputController } from '@/phaser/input/raceInput'
import { RaceScene } from '@/phaser/scenes/RaceScene'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'
import { renderTrees } from '@/phaser/rendering/treeRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { raceZones } from '@/phaser/rendering/zoneSceneLayer'
import { RaceSession, type RaceSessionPort } from '@/application/race/raceSession'
import type { RaceStep } from '@/domain/race/raceEngine'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { createRaceHud } from '@/ui/screens/raceHud'
import { raceRenderFrames } from '@/presentation/raceRenderFrames'
import { bindRacePointer, steeringFromDrag } from '@/phaser/input/racePointer'

function pointer(type: string, id: number, clientX = 0): Event {
  const event = new Event(type, { bubbles: true, cancelable: true })
  Object.defineProperties(event, { pointerId: { value: id }, clientX: { value: clientX } })
  return event
}

function touchSteering(canvas: HTMLCanvasElement, type: string, x: number): void {
  const event = pointer(type, 1, x)
  Object.defineProperty(event, 'pointerType', { value: 'touch' })
  canvas.dispatchEvent(event)
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

function signAtlasFixture() {
  vi.stubGlobal('Path2D', class {})
  const context = {
    save: vi.fn(), restore: vi.fn(), translate: vi.fn(), scale: vi.fn(), beginPath: vi.fn(),
    roundRect: vi.fn(), fill: vi.fn(), stroke: vi.fn(),
    createLinearGradient: () => ({ addColorStop: vi.fn() }),
  }
  const sheet = { getContext: () => context, add: vi.fn(() => true), refresh: vi.fn() }
  const textures = { createCanvas: vi.fn(() => sheet), remove: vi.fn(), exists: () => false }
  const image = vi.fn(() => ({
    visible: true, setVisible(value: boolean) { this.visible = value },
    setDepth: vi.fn().mockReturnThis(), setRotation: vi.fn().mockReturnThis(),
    setDisplaySize: vi.fn().mockReturnThis(), setFlipX: vi.fn().mockReturnThis(),
  }))
  return { textures, sheet, image }
}

function createScene(controls: RaceInputController, session: Pick<RaceSessionPort, 'snapshot'>, steeringSensitivity?: 0.75 | 1 | 1.5, pixelRatio = 1, previewOrigin?: 'editor' | 'solo-drift') {
  const canvas = document.createElement('canvas')
  canvas.width = 2000
  canvas.style.width = '500px'
  document.body.append(canvas)
  const track = { ...createStarterTrack(asTrackId('steering-fixture'), 1), trees: [] }
  let overlay: AppOverlay = { type: 'none' }
  const controller = { snapshot: () => ({ mode: 'race', overlay, currentTrack: track, previewOrigin, preferences: { lighting: 'day', steeringSensitivity } }), dispatch: vi.fn() }
  const trackGeometry = buildTrackGeometry(track)
  const geometry = { get: () => trackGeometry }
  // Exercise the real sign renderer and scene lifecycle without a WebGL context.
  const signs = signAtlasFixture()
  const createGraphics = () => ({
    depth: 0, visible: true,
    setDepth(depth: number) { this.depth = depth; return this },
    setBlendMode() { return this },
    setVisible(visible: boolean) { this.visible = visible; return this },
    fillStyle: vi.fn(), beginPath: vi.fn(), moveTo: vi.fn(), lineTo: vi.fn(),
    closePath: vi.fn(), fillPath: vi.fn(), lineStyle: vi.fn(), lineBetween: vi.fn(),
    fillTriangle: vi.fn(), strokePath: vi.fn(), fillCircle: vi.fn(), clear: vi.fn(),
  })
  const camera = {
    width: 320 * pixelRatio,
    height: 180 * pixelRatio,
    scrollX: 0,
    scrollY: 0,
    zoom: 1,
    rotation: 0,
    setBackgroundColor: vi.fn(),
    setZoom(zoom: number) { this.zoom = zoom },
  }
  const shutdown: (() => void)[] = []
  const editorSleep = vi.fn()
  const scene = new RaceScene(controller as never, session as never, controls, { geometry: geometry as never, racePerformance: undefined, frameDiagnostics: undefined, renderPixelRatio: () => pixelRatio })
  Object.assign(scene, {
    game: { canvas, scene: { isActive: () => true, sleep: editorSleep } },
    textures: signs.textures,
    add: { graphics: createGraphics, image: signs.image },
    cameras: { main: camera },
    events: { once: (_event: string, callback: () => void, context: unknown) => { shutdown.push(callback.bind(context)) } },
    input: { on: vi.fn(), off: vi.fn() },
    scale: { width: 2000 },
  })
  scene.create()
  return { canvas, camera, scene, signs, editorSleep, dispatch: controller.dispatch,
    setOverlay: (next: AppOverlay) => { overlay = next },
    shutdown: () => { for (const close of shutdown.splice(0)) close() } }
}

function recoverySession() {
  let finishing = false
  const step: RaceStep = (state) => ({
    state: {
      ...state,
      phase: finishing ? 'finished' : 'running',
      vehicles: state.vehicles.map((vehicle) => vehicle.player
        ? { ...vehicle, x: vehicle.x + 1000, speed: 20, lap: 1 }
        : vehicle),
    },
    events: finishing ? [{ type: 'race-finished', reason: 'water' }] : [],
  })
  const session = new RaceSession({
    scoreStore: { forTrack: () => [], record: () => false, removeTrack: () => false },
    random: { next: () => 0.5 },
    feedback: { unlock() {}, setEnabled() {}, handle() {}, silenceContinuous() {}, destroy() {} },
    step,
  })
  session.start(createStarterTrack(asTrackId('keyboard-recovery'), 1), { car: 'blue', difficulty: 'normal', laps: 3 })
  return { session, finish: () => { finishing = true } }
}

it('sleeps the editor before preparing the test drive zone layer', () => {
  const { session } = recoverySession()
  vi.mocked(raceZones).mockClear()
  reserveShadows.mockClear()
  const { editorSleep, shutdown } = createScene(new RaceInputController(), session, undefined, 1, 'editor')
  try {
    expect(reserveShadows).toHaveBeenCalledExactlyOnceWith(session.snapshot().state?.vehicles.length, false)
    expect(editorSleep).toHaveBeenCalledExactlyOnceWith('EditorScene')
    expect(raceZones).toHaveBeenCalledOnce()
    expect(editorSleep).toHaveBeenCalledBefore(vi.mocked(raceZones))
  } finally {
    shutdown()
  }
})

describe('race canvas steering', () => {
  it('shows the FPS readout only when enabled and the race is running', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const hud = createRaceHud({ preferences: { showFps: true } } as never, session, controls, { pause() {} })
    document.body.append(hud.element)
    try {
      const fps = hud.element.querySelector<HTMLElement>('.race-fps')
      expect(fps?.hidden).toBe(true)
      for (let frame = 0; frame < 240; frame += 1) session.advance(1 / 60, { steering: 0, throttle: 0, braking: false })
      expect(fps?.hidden).toBe(false)
      raceRenderFrames.publish(1000)
      for (let frame = 0; frame < 120; frame += 1) session.advance(1 / 60, { steering: 0, throttle: 0, braking: false })
      expect(fps?.textContent).toBe('… FPS')
      for (let frame = 1; frame <= 60; frame += 1) raceRenderFrames.publish(1000 + frame * (1000 / 60))
      expect(fps?.textContent).toBe('60 FPS')
      session.setPaused(true)
      expect(fps?.hidden).toBe(true)
      for (let frame = 0; frame <= 30; frame += 1) raceRenderFrames.publish(3000 + frame * (1000 / 30))
      expect(fps?.textContent).toBe('60 FPS')
    } finally {
      hud.destroy()
    }
  })

  it('keeps the FPS readout off by default', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const hud = createRaceHud({ preferences: {} } as never, session, controls, { pause() {} })
    try {
      expect(hud.element.querySelector<HTMLElement>('.race-fps')?.hidden).toBe(true)
    } finally {
      hud.destroy()
    }
  })

  it.each([1, 2, 3])('initializes camera density at %sx without changing CSS steering travel', (ratio) => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, camera, shutdown } = createScene(controls, session, 1, ratio)
    try {
      expect(camera.zoom).toBe(ratio)
      expect(camera.width / camera.zoom).toBe(320)
      expect(camera.height / camera.zoom).toBe(180)
      canvas.dispatchEvent(pointer('pointerdown', 1, 100))
      canvas.dispatchEvent(pointer('pointermove', 1, 196))
      expect(controls.snapshot().steering).toBe(1)
    } finally {
      shutdown()
    }
  })

  it.each([[0.75, 118], [1, 88], [1.5, 59]] as const)('allows precise corrections and full lock at sensitivity %s', (sensitivity, fullLock) => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, shutdown } = createScene(controls, session, sensitivity)
    try {
      canvas.dispatchEvent(pointer('pointerdown', 1, 200))
      canvas.dispatchEvent(pointer('pointermove', 1, 216))
      expect(controls.snapshot().steering).toBeLessThan(0.12)
      canvas.dispatchEvent(pointer('pointermove', 1, 200 + fullLock - 1))
      expect(controls.snapshot().steering).toBeLessThan(1)
      canvas.dispatchEvent(pointer('pointermove', 1, 200 + fullLock))
      expect(controls.snapshot().steering).toBe(1)
      canvas.dispatchEvent(pointer('pointermove', 1, 200 - fullLock))
      expect(controls.snapshot().steering).toBe(-1)
    } finally { shutdown() }
  })

  it.each([0.75, 1, 1.5] as const)('uses identical drag sensitivity across the screen at %s', sensitivity => {
    const controls = new RaceInputController()
    const canvas = document.createElement('canvas')
    const binding = bindRacePointer(canvas, 'steering', controls, { getSensitivity: () => sensitivity })
    document.body.append(canvas)
    try {
      for (const start of [48, window.innerWidth / 2, window.innerWidth - 48]) {
        touchSteering(canvas, 'pointerdown', start)
        for (const direction of [-1, 1]) {
          touchSteering(canvas, 'pointermove', start + direction * 36)
          expect(controls.snapshot().steering).toBeCloseTo(steeringFromDrag(direction * 36 * sensitivity))
          touchSteering(canvas, 'pointermove', start)
          expect(controls.snapshot().steering).toBe(0)
        }
        touchSteering(canvas, 'pointerup', start)
      }
    } finally { binding.destroy() }
  })

  it('does not amplify near-edge drags and regrabs at neutral immediately', () => {
    const controls = new RaceInputController()
    const canvas = document.createElement('canvas')
    const binding = bindRacePointer(canvas, 'steering', controls, { getSensitivity: () => .75 })
    document.body.append(canvas)
    try {
      touchSteering(canvas, 'pointerdown', 200)
      touchSteering(canvas, 'pointermove', 320)
      expect(controls.snapshot().steering).toBe(1)
      touchSteering(canvas, 'pointerup', 320)
      expect(controls.snapshot().steering).toBe(0)
      touchSteering(canvas, 'pointerdown', 48)
      expect(controls.snapshot().steering).toBe(0)
      touchSteering(canvas, 'pointermove', 12)
      expect(controls.snapshot().steering).toBeCloseTo(steeringFromDrag(-36 * .75))
      touchSteering(canvas, 'pointermove', 168)
      expect(controls.snapshot().steering).toBe(1)
    } finally { binding.destroy() }
  })

  it('shares four turn glyphs across every sign and retires the sheet on rematch', () => {
    const { session } = recoverySession()
    const { signs, shutdown, scene } = createScene(new RaceInputController(), session)
    try {
      expect(signs.textures.createCanvas).toHaveBeenCalledWith('race-turn-signs', 256, 256)
      expect(signs.sheet.add).toHaveBeenCalledTimes(4)
      expect(signs.sheet.refresh).toHaveBeenCalledOnce()
      expect(signs.image).toHaveBeenCalled()
      shutdown()
      expect(signs.textures.remove).toHaveBeenCalledWith('race-turn-signs')
      scene.create()
      expect(signs.sheet.refresh).toHaveBeenCalledTimes(2)
    } finally { shutdown() }
    expect(signs.textures.remove).toHaveBeenCalledTimes(2)
  })

  it('keeps an undecorated road clear as the camera moves and builds trees once per race', () => {
    const renderProps = vi.spyOn(SceneryRenderer.prototype, 'render')
    vi.mocked(renderTrees).mockClear()
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { scene, camera, shutdown } = createScene(controls, session)
    const presentation = scene as unknown as { renderGroundPresentation(night: boolean, rotation?: number): void }
    try {
      expect(renderTrees).toHaveBeenCalledTimes(1)
      // Static race trees must not be clipped to the initial camera window.
      // The non-WebGL test scene uses the normal image path.
      expect(renderTrees).toHaveBeenCalledWith(
        expect.objectContaining({ depth: WORLD_RENDER_DEPTH.scenery }), [], false,
        { terrainSurface: expect.anything(), environment: 'grass', viewBounds: undefined, staticGpuBatch: false,
        canopyGraphics: expect.objectContaining({ depth: WORLD_RENDER_DEPTH.tallScenery }), material: 'none' },
      )
      const call = vi.mocked(renderTrees).mock.calls[0]
      expect(call?.[0]).not.toBe(call?.[3]?.canopyGraphics)
      for (let i = 1; i <= 10; i++) {
        camera.scrollX = i * 1_000
        camera.scrollY = i * 500
        camera.zoom = i % 2 ? 0.8 : 1
        presentation.renderGroundPresentation(false, i / 10)
      }
      expect(renderProps.mock.lastCall?.[2]).toEqual([])
      expect(renderTrees).toHaveBeenCalledTimes(1)
      shutdown()
      scene.create()
      expect(renderTrees).toHaveBeenCalledTimes(2)
    } finally {
      renderProps.mockRestore()
      shutdown()
    }
  })

  it.each(['canvas', 'pad'] as const)('backs off immediately after overtravel on the %s while braking', (surface) => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, shutdown } = createScene(controls, session, 1.5)
    const hud = createRaceHud({ preferences: { steeringSensitivity: 1.5 } } as never, session, controls, { pause() {} })
    document.body.append(hud.element)
    try {
      const pad = hud.element.querySelector<HTMLElement>('[data-race-steering]')
      const brake = hud.element.querySelector<HTMLElement>('[data-action="brake"]')
      if (!pad || !brake) throw new Error('Missing race controls')
      const target = surface === 'canvas' ? canvas : pad
      brake.dispatchEvent(pointer('pointerdown', 2, 480))
      target.dispatchEvent(pointer('pointerdown', 1, 200))
      target.dispatchEvent(pointer('pointermove', 1, 350))
      expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
      target.dispatchEvent(pointer('pointermove', 1, 330))
      expect(controls.snapshot().steering).toBeGreaterThan(0)
      expect(controls.snapshot().steering).toBeLessThan(1)
      expect(controls.snapshot().braking).toBe(true)
      target.dispatchEvent(pointer('pointermove', 1, 140))
      expect(controls.snapshot()).toMatchObject({ steering: -1, braking: true })
      target.dispatchEvent(pointer('pointermove', 1, 160))
      expect(controls.snapshot().steering).toBeLessThan(0)
      expect(controls.snapshot().steering).toBeGreaterThan(-1)
      target.dispatchEvent(pointer('pointerup', 1))
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: true })
      target.dispatchEvent(pointer('pointerdown', 3, 200))
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: true })
      target.dispatchEvent(pointer('pointermove', 3, 264))
      expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
    } finally {
      hud.destroy()
      shutdown()
    }
  })

  it.each(['canvas', 'pad'] as const)(
    'responds to a rapid steering reversal on the %s after the brake finger slides and lifts', (surface) => {
      const controls = new RaceInputController()
      const { session } = recoverySession()
      const { canvas, shutdown } = createScene(controls, session)
      const hud = createRaceHud({ preferences: {} } as never, session, controls, { pause() {} })
      document.body.append(hud.element)
      try {
        const pad = hud.element.querySelector<HTMLElement>('[data-race-steering]')
        const brake = hud.element.querySelector<HTMLElement>('[data-action="brake"]')
        if (!pad || !brake) throw new Error('Missing race controls')
        const steering = surface === 'canvas' ? canvas : pad

        steering.dispatchEvent(pointer('pointerdown', 1, 200))
        steering.dispatchEvent(pointer('pointermove', 1, 296))
        expect(controls.snapshot()).toMatchObject({ steering: 1, braking: false })
        brake.dispatchEvent(pointer('pointerdown', 2, 480))
        expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
        canvas.dispatchEvent(pointer('pointermove', 2, 320))
        expect(controls.snapshot()).toMatchObject({ steering: 1, braking: true })
        canvas.dispatchEvent(pointer('pointerup', 2, 320))
        expect(controls.snapshot()).toMatchObject({ steering: 1, braking: false })

        // The browser batches an overshoot and the first counter-steer into
        // one move. Its final position alone is still beyond the old lock.
        const reversal = pointer('pointermove', 1, 360)
        Object.defineProperty(reversal, 'getCoalescedEvents', {
          value: () => [pointer('pointermove', 1, 500), pointer('pointermove', 1, 360)],
        })
        steering.dispatchEvent(reversal)
        expect(controls.snapshot().steering).toBeLessThan(0)
        expect(controls.snapshot().braking).toBe(false)
      } finally {
        hud.destroy()
        shutdown()
      }
    },
  )

  it.each(['pointercancel', 'lostpointercapture'])(
    'cancels only the affected finger on %s', (eventType) => {
      const controls = new RaceInputController()
      const { canvas, shutdown } = createScene(controls, { snapshot: () => ({ state: { vehicles: [] } }) } as never)
      const brake = document.createElement('button')
      document.body.append(brake)
      const binding = bindRacePointer(brake, 'brake', controls)
      try {
        canvas.dispatchEvent(pointer('pointerdown', 201, 100))
        canvas.dispatchEvent(pointer('pointermove', 201, 196))
        brake.dispatchEvent(pointer('pointerdown', 202, 480))
        brake.dispatchEvent(pointer(eventType, 202, 480))
        expect(controls.snapshot()).toMatchObject({ steering: 1, braking: false })
        brake.dispatchEvent(pointer('pointerdown', 203, 480))
        canvas.dispatchEvent(pointer(eventType, 201, 148))
        expect(controls.snapshot()).toMatchObject({ steering: 0, braking: true })
      } finally { binding.destroy(); shutdown() }
    },
  )
  it.each([
    [110, 'steer-first'], [110, 'brake-first'],
    [340, 'steer-first'], [340, 'brake-first'],
  ] as const)(
    'keeps steering responsive from x=%s while braking (%s)', (x, order) => {
      const controls = new RaceInputController()
      const canvas = document.createElement('canvas')
      const brake = document.createElement('button')
      document.body.append(canvas, brake)
      const steering = bindRacePointer(canvas, 'steering', controls)
      const pedal = bindRacePointer(brake, 'brake', controls)
      const touch = (target: HTMLElement, type: string, id: number, clientX: number): void => {
        const event = pointer(type, id, clientX)
        Object.defineProperty(event, 'pointerType', { value: 'touch' })
        target.dispatchEvent(event)
      }
      const snapshot = () => controls.snapshot()
      try {
        if (order === 'brake-first') touch(brake, 'pointerdown', 2, 480)
        touch(canvas, 'pointerdown', 1, x)
        touch(canvas, 'pointermove', 1, x + 80)
        if (order === 'steer-first') touch(brake, 'pointerdown', 2, 480)
        expect(snapshot().steering).toBeGreaterThan(.5)
        expect(snapshot().braking).toBe(true)
        touch(canvas, 'pointermove', 1, x - 80)
        expect(snapshot().steering).toBeLessThan(-.5)
        expect(snapshot().braking).toBe(true)
        // The brake finger slides onto the canvas and releases without
        // acquiring steering or interrupting the original steering finger.
        touch(canvas, 'pointermove', 2, 480)
        expect(snapshot().steering).toBeLessThan(-.5)
        expect(snapshot().braking).toBe(true)
        touch(canvas, 'pointerup', 2, 480)
        expect(snapshot().braking).toBe(false)
        expect(snapshot().steering).toBeLessThan(-.5)
        touch(canvas, 'pointermove', 1, x + 80)
        expect(snapshot().steering).toBeGreaterThan(.5)
        touch(brake, 'pointerdown', 2, 480)
        expect(snapshot().braking).toBe(true)
        touch(canvas, 'pointerup', 1, x + 80)
        expect(snapshot()).toMatchObject({ steering: 0, braking: true })
        touch(canvas, 'pointerdown', 3, x + 10)
        touch(canvas, 'pointermove', 3, x + 90)
        expect(snapshot().steering).toBeGreaterThan(.5)
        expect(snapshot().braking).toBe(true)
        touch(canvas, 'pointerup', 3, x + 90)
        touch(brake, 'pointerup', 2, 480)
        expect(snapshot().braking).toBe(false)
        expect(snapshot()).toMatchObject({ steering: 0, braking: false })
      } finally { pedal.destroy(); steering.destroy() }
    },
  )
  it('uses CSS-pixel movement and releases on capture loss and scene shutdown', () => {
    const controls = new RaceInputController()
    const session = { snapshot: () => ({ state: { vehicles: [] } }) } as never
    const { canvas, shutdown } = createScene(controls, session)

    canvas.dispatchEvent(pointer('pointerdown', 21, 930))
    expect(controls.snapshot().steering).toBe(0)
    canvas.dispatchEvent(pointer('pointermove', 21, 1026))
    expect(controls.snapshot().steering).toBe(1)
    canvas.dispatchEvent(pointer('lostpointercapture', 21))
    expect(controls.snapshot().steering).toBe(0)
    canvas.dispatchEvent(pointer('pointerdown', 22, 500))
    canvas.dispatchEvent(pointer('pointermove', 22, 404))
    expect(controls.snapshot().steering).toBe(-1)
    shutdown()
    expect(controls.snapshot().steering).toBe(0)
    canvas.dispatchEvent(pointer('pointerdown', 23, 500))
    canvas.dispatchEvent(pointer('pointermove', 23, 596))
    expect(controls.snapshot().steering).toBe(0)
  })

  it('keeps brake-button touches separate from canvas steering', () => {
    const controls = new RaceInputController()
    const session = { snapshot: () => ({ state: { vehicles: [] } }) } as never
    const { canvas, shutdown } = createScene(controls, session)
    const brake = document.createElement('button')
    document.body.append(brake)
    const brakeBinding = bindRacePointer(brake, 'brake', controls)
    Object.defineProperty(canvas, 'getBoundingClientRect', {
      value: () => ({ left: 0, width: 500, top: 0, height: 700 }),
    })
    const touch = (type: string, id: number, x: number): Event => {
      const event = pointer(type, id, x)
      Object.defineProperty(event, 'pointerType', { value: 'touch' })
      return event
    }
    try {
      brake.dispatchEvent(touch('pointerdown', 90, 450))
      brake.dispatchEvent(touch('pointermove', 90, 400))
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: true })
      canvas.dispatchEvent(touch('pointerdown', 91, 100))
      canvas.dispatchEvent(touch('pointermove', 91, 196))
      expect(controls.snapshot().steering).toBe(1)
      canvas.dispatchEvent(touch('pointerup', 91, 196))
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: true })
    } finally {
      brakeBinding.destroy()
      shutdown()
    }
  })

  it.each(['canvas', 'pad'] as const)('shows the held wheel angle from %s and centers instantly on release and regrab', surface => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, shutdown } = createScene(controls, session)
    const hud = createRaceHud({ preferences: {} } as never, session, controls, { pause() {} })
    document.body.append(hud.element)
    try {
      const pad = hud.element.querySelector<HTMLElement>('[data-race-steering]')
      const wheel = pad?.querySelector<HTMLElement>('.steering-wheel')
      const indicator = pad?.querySelector<HTMLElement>('.steering-wheel-indicator')
      if (!pad || !wheel || !indicator) throw new Error('Missing steering wheel or indicator')
      expect(indicator.querySelector('.steering-wheel-dot')).not.toBeNull()
      expect(wheel.querySelector('.steering-wheel-dot')).toBeNull()
      expect(pad.querySelector('.steering-wheel-center')).not.toBeNull()
      const target = surface === 'canvas' ? canvas : pad
      const frame = () => session.advance(1 / 60, controls.snapshot())
      target.dispatchEvent(pointer('pointerdown', 1, 200))
      target.dispatchEvent(pointer('pointermove', 1, 296))
      frame()
      expect(pad.getAttribute('aria-valuenow')).toBe('1.00')
      expect(indicator.style.transform).toBe('rotate(100deg)')
      expect(wheel.style.transform).toBe('')
      target.dispatchEvent(pointer('pointerup', 1, 248))
      frame()
      expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
      expect(indicator.style.transform).toBe('rotate(0deg)')
      expect(wheel.style.transform).toBe('')
      target.dispatchEvent(pointer('pointerdown', 2, 300))
      target.dispatchEvent(pointer('pointermove', 2, 300))
      expect(controls.snapshot().steering).toBe(0)
      frame()
      expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
      target.dispatchEvent(pointer('pointerup', 2, 300))
      frame()
      expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
      expect(indicator.style.transform).toBe('rotate(0deg)')
      expect(wheel.style.transform).toBe('')
    } finally { hud.destroy(); shutdown() }
  })

  it('ignores keyboard recovery during countdown, pause, and after finish', () => {
    const controls = new RaceInputController()
    const { session, finish } = recoverySession()
    const { shutdown } = createScene(controls, session)
    const assertRejected = () => {
      controls.setKeyboard('a', true)
      controls.setKeyboard(' ', true)
      const before = session.snapshot()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r' }))
      expect(session.snapshot()).toBe(before)
      expect(controls.snapshot()).toMatchObject({ steering: -1, braking: true })
      controls.reset()
    }
    try {
      assertRejected()
      session.advance(3.7, controls.snapshot())
      session.advance(1 / 60, controls.snapshot())
      session.setPaused(true)
      assertRejected()
      session.setPaused(false)
      finish()
      session.advance(1 / 60, controls.snapshot())
      assertRejected()
    } finally {
      shutdown()
    }
  })

  it('does not reapply a held throttle from key repeat after a reset', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { shutdown } = createScene(controls, session)
    try {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }))
      expect(controls.snapshot().throttle).toBe(1)
      controls.reset()
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w', repeat: true }))
      expect(controls.snapshot().throttle).toBe(0)
      window.dispatchEvent(new KeyboardEvent('keyup', { key: 'w' }))
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'w' }))
      expect(controls.snapshot().throttle).toBe(1)
    } finally {
      shutdown()
    }
  })

  it.each(['keyboard', 'gamepad'] as const)('recovers via %s and cancels a held canvas pointer', (device) => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    session.advance(3.7, controls.snapshot())
    session.advance(1 / 60, controls.snapshot())
    const { canvas, shutdown } = createScene(controls, session)
    const hud = createRaceHud({ preferences: {} } as never, session, controls, { pause() {} })
    document.body.append(hud.element)
    try {
      const pad = hud.element.querySelector<HTMLElement>('[data-race-steering]')
      const brake = hud.element.querySelector<HTMLElement>('[data-action="brake"]')
      if (!pad || !brake) throw new Error('Missing race controls')
      canvas.dispatchEvent(pointer('pointerdown', 21, 100))
      canvas.dispatchEvent(pointer('pointermove', 21, 196))
      pad.dispatchEvent(pointer('pointerdown', 22, 100))
      pad.dispatchEvent(pointer('pointermove', 22, 196))
      brake.dispatchEvent(pointer('pointerdown', 23))
      controls.setKeyboard(' ', true)
      const before = session.snapshot()
      const padSample = { axes: [0], buttons: [] }
      if (device === 'keyboard') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'R' }))
      else controls.setGamepad(padSample, DEFAULT_BINDINGS.gamepad.recover)
      expect(session.snapshot().state?.vehicles[0]?.x).not.toBe(before.state?.vehicles[0]?.x)
      expect(session.snapshot().state?.vehicles[0]).toMatchObject({ speed: 0, lap: 1 })
      expect(controls.snapshot()).toMatchObject({ steering: 0, braking: false })
      expect(pad.getAttribute('aria-valuenow')).toBe('0.00')
      expect(brake.classList.contains('pressed')).toBe(false)
      canvas.dispatchEvent(pointer('pointermove', 21, 4))
      expect(controls.snapshot().steering).toBe(0)
      pad.dispatchEvent(pointer('pointerdown', 22, 100))
      pad.dispatchEvent(pointer('pointermove', 22, 196))
      expect(controls.snapshot().steering).toBe(1)
      pad.dispatchEvent(pointer('pointerup', 22))
      expect(controls.snapshot().steering).toBe(0)
      canvas.dispatchEvent(pointer('pointerdown', 21, 100))
      expect(controls.snapshot().steering).toBe(0)
      canvas.dispatchEvent(pointer('pointermove', 21, -92))
      expect(controls.snapshot().steering).toBe(-1)
      const recovered = session.snapshot()
      if (device === 'keyboard') window.dispatchEvent(new KeyboardEvent('keydown', { key: 'r', repeat: true }))
      else controls.setGamepad(padSample, undefined)
      expect(session.snapshot()).toBe(recovered)
      expect(controls.snapshot().steering).toBe(-1)
    } finally {
      hud.destroy()
      shutdown()
    }
  })

  it.each([
    ['solo-drift', 'pause-race'],
    ['editor', 'exit-editor-test-drive'],
  ] as const)('routes keyboard and gamepad Pause for %s', (origin, type) => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, dispatch, shutdown } = createScene(controls, session, undefined, 1, origin)
    try {
      canvas.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }))
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type })
      dispatch.mockClear()
      controls.setGamepad({ axes: [], buttons: [] }, DEFAULT_BINDINGS.gamepad.pause)
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type })
    } finally { shutdown() }
  })

  it('keeps keyboard navigation available and isolates pause from open or closing overlays', () => {
    const controls = new RaceInputController()
    const { session } = recoverySession()
    const { canvas, dispatch, setOverlay, shutdown } = createScene(controls, session)
    const pad = { axes: [], buttons: [] }
    const pauseButton = DEFAULT_BINDINGS.gamepad.pause
    function pressKey(key: string): KeyboardEvent {
      const event = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })
      canvas.dispatchEvent(event)
      return event
    }
    try {
      expect(pressKey('Tab').defaultPrevented).toBe(false)
      expect(pressKey('Enter').defaultPrevented).toBe(false)
      setOverlay({ type: 'pause' })
      controls.setGamepad(pad, pauseButton)
      expect(pressKey('Escape').defaultPrevented).toBe(false)
      expect(dispatch).not.toHaveBeenCalled()
      document.addEventListener('keydown', event => {
        event.preventDefault()
        setOverlay({ type: 'none' })
      }, { once: true })
      expect(pressKey('Escape').defaultPrevented).toBe(true)
      expect(dispatch).not.toHaveBeenCalled()
      expect(pressKey('Escape').defaultPrevented).toBe(true)
      expect(dispatch).toHaveBeenCalledExactlyOnceWith({ type: 'pause-race' })
      controls.setGamepad(pad, pauseButton)
      expect(dispatch).toHaveBeenCalledTimes(2)
      shutdown()
      controls.setGamepad(pad, pauseButton)
      expect(pressKey('Escape').defaultPrevented).toBe(false)
      expect(dispatch).toHaveBeenCalledTimes(2)
    } finally {
      shutdown()
    }
  })
})
