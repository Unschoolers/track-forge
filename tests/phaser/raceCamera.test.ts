import { describe, expect, it } from 'vitest'
import {
  advanceRaceCamera,
  createRaceCamera,
  raceCameraView,
  comfortCameraZoom,
  COMFORT_CAMERA_TUNING,
} from '@/phaser/camera/raceCamera'
import { createRace } from '@/domain/race/raceFactory'
import { interpolateRaceState } from '@/application/race/racePresentation'
import { buildRaceCameraHints } from '@/domain/race/trackContext'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildRoadPath, nearestPathPoint } from '@/domain/track/pathBuilder'

describe('race camera', () => {
  function screenPosition(
    player: { x: number; y: number },
    camera: ReturnType<typeof createRaceCamera>,
    viewport: { width: number; height: number },
  ) {
    const rotation = -camera.angle - Math.PI / 2
    const dx = player.x - camera.x
    const dy = player.y - camera.y
    return {
      x: viewport.width / 2 + (dx * Math.cos(rotation) - dy * Math.sin(rotation)) * camera.zoom,
      y: viewport.height / 2 + (dx * Math.sin(rotation) + dy * Math.cos(rotation)) * camera.zoom,
    }
  }

  it.each([
    { width: 320, height: 568, angle: 0, dynamicZoom: true },
    { width: 390, height: 844, angle: -Math.PI / 2, dynamicZoom: false },
    { width: 844, height: 390, angle: Math.PI / 3, dynamicZoom: true },
  ])('holds the lower third without losing lateral bend preview at $width × $height', ({ width, height, angle, dynamicZoom }) => {
    const player = { x: 950, y: -250 }
    const viewport = { width, height }
    const forward = { x: Math.cos(angle), y: Math.sin(angle) }
    const target = { x: player.x + 140 * forward.x - 60 * forward.y, y: player.y + 140 * forward.y + 60 * forward.x }
    const camera = advanceRaceCamera(createRaceCamera({ ...player, angle }), {
      target, preview: [player, target], roadAngle: angle, speed: 220, upcomingCurve: 0.3, shake: 0,
    }, { viewport, dynamicZoom, steering: 0 }, 0.1)
    const view = raceCameraView(camera, player, { width, height, dynamicZoom, countdown: 0 })
    const screen = screenPosition(player, { ...camera, ...view }, viewport)
    expect(screen.y).toBeCloseTo(height * 2 / 3)
    expect(screen.x).toBeCloseTo(screenPosition(player, camera, viewport).x)
    expect(screen.x).toBeLessThan(width / 2)
    expect(view.zoom).toBe(camera.zoom)
  })

  it.each([{ width: 1920, height: 1080 }, { width: 3840, height: 2160 }, { width: 1080, height: 1920 }])(
    'preserves road coverage and player anchoring at $width × $height', viewport => {
      const scale = Math.min(viewport.width, viewport.height) / 640
      const reference = { width: viewport.width / scale, height: viewport.height / scale }
      const player = { x: 50, y: 100, angle: 0 }
      const hints = { target: { x: 190, y: 60 }, preview: [player, { x: 190, y: 60 }], roadAngle: 0, speed: 220, upcomingCurve: 0.2, shake: 0 }
      const options = { dynamicZoom: true, steering: 0 }
      const camera = createRaceCamera(player)
      const small = advanceRaceCamera(camera, hints, { ...options, viewport: reference }, 0.1)
      const large = advanceRaceCamera(camera, hints, { ...options, viewport }, 0.1)
      expect(large).toEqual(small)
      const view = raceCameraView(large, player, { ...viewport, ...options, countdown: 0 })
      const smallView = raceCameraView(small, player, { ...reference, ...options, countdown: 0 })
      expect(view.zoom).toBeCloseTo(smallView.zoom * scale)
      expect(screenPosition(player, { ...large, ...view }, viewport).y).toBeCloseTo(viewport.height * 2 / 3)
      expect(viewport.width / view.zoom).toBeCloseTo(reference.width / smallView.zoom)
      const fixed = raceCameraView(large, player, { ...viewport, dynamicZoom: false, countdown: 0 })
      expect(fixed.zoom).toBeCloseTo(1.18 * scale)
    },
  )

  it('pulls back from twice the grid zoom to normal at green with the car steady through GO', () => {
    const viewport = { width: 390, height: 844 }
    const player = { x: 35, y: 12, angle: -Math.PI / 4 }
    const camera = createRaceCamera(player)
    const viewAt = (countdown: number) => raceCameraView(camera, player, {
      ...viewport, dynamicZoom: true, countdown,
    })
    const seconds = [4, 3.7, 1.85, 1, 0.01, 0]
    const views = seconds.map(viewAt)
    for (const view of views) {
      const screen = screenPosition(player, { ...camera, ...view }, viewport)
      expect(screen.x).toBeCloseTo(viewport.width / 2)
      expect(screen.y).toBeCloseTo(viewport.height * 2 / 3)
    }
    expect(viewAt(4)).toEqual(viewAt(3.7))
    expect(viewAt(3.7).zoom).toBe(2 * camera.zoom)
    expect(viewAt(1.85).zoom).toBeCloseTo(1.5 * camera.zoom)
    expect(viewAt(1).zoom).toBeGreaterThan(camera.zoom)
    expect(viewAt(0.01).zoom).toBeCloseTo(camera.zoom, 4)
    expect(viewAt(0).zoom).toBe(camera.zoom)
    expect(viewAt(-1)).toEqual(viewAt(0))
  })

  it('respects fixed zoom, reduced motion and the separate comfort framing on the grid', () => {
    const player = { x: 0, y: 0, angle: 0 }
    const camera = createRaceCamera(player)
    const options = { width: 390, height: 844, dynamicZoom: true, countdown: 3.7 }
    expect(raceCameraView(camera, player, { ...options, dynamicZoom: false }).zoom).toBe(1.18)
    expect(raceCameraView(camera, player, { ...options, reducedMotion: true }).zoom).toBe(camera.zoom)
    const comfort = createRaceCamera(player, { comfortMode: true })
    expect(raceCameraView(comfort, player, { ...options, comfortMode: true })).toMatchObject({
      x: player.x, y: player.y, zoom: comfort.zoom,
    })
  })

  it.each([-1, -2])('limits comfort rotation and settles at heading %s after a reversal', (targetHeading) => {
    const options = { comfortMode: true, dynamicZoom: true, steering: 1 }
    let camera = createRaceCamera({ x: 0, y: 0, angle: 0 }, options)
    let previousVelocity = 0
    const dt = 1 / 60
    for (let frame = 0; frame < 600; frame++) {
      const next = advanceRaceCamera(camera, {
        target: { x: 0, y: 0 }, roadAngle: frame < 90 ? 2 : targetHeading,
        upcomingCurve: 1, speed: 250, shake: 6,
      }, options, dt)
      const velocity = (next.angle - camera.angle) / dt
      expect(Math.abs(velocity)).toBeLessThanOrEqual(Math.PI / 4 + 1e-8)
      expect(Math.abs(velocity - previousVelocity)).toBeLessThanOrEqual(COMFORT_CAMERA_TUNING.angularAcceleration * dt + 1e-8)
      expect(next.shake).toEqual({ x: 0, y: 0 })
      expect(next.zoom).toBe(camera.zoom)
      // The -1 radian case has an unambiguous reversal; the near-antipodal
      // -2 case may continue through +π as the camera slows.
      if (targetHeading === -1 && frame === 179) expect(velocity).toBeLessThan(0)
      previousVelocity = velocity
      camera = next
    }
    const error = Math.atan2(Math.sin(targetHeading - camera.angle), Math.cos(targetHeading - camera.angle))
    expect(Math.abs(error)).toBeLessThan(0.01)
    expect(Math.abs(previousVelocity)).toBeLessThan(0.01)
  })

  it('uses closer fixed framing on larger logical viewports, independent of speed and steering', () => {
    const phone = { width: 390, height: 844 }
    const desktop = { width: 1440, height: 900 }
    expect(comfortCameraZoom(phone)).toBe(1.18)
    expect(comfortCameraZoom(desktop)).toBeGreaterThan(1.5)
    const options = { comfortMode: true, dynamicZoom: true, steering: 1, viewport: desktop }
    const initial = createRaceCamera({ x: 0, y: 0, angle: 0 }, options)
    const hints = { target: { x: 150, y: 0 }, preview: [{ x: 0, y: 0 }], roadAngle: 0,
      upcomingCurve: 1, speed: 300, shake: 6 }
    const next = advanceRaceCamera(initial, hints, options, 1 / 60)
    expect(next.zoom).toBe(initial.zoom)
    expect(next.x).toBeLessThan(advanceRaceCamera(initial, hints, { dynamicZoom: false, steering: 1, viewport: desktop }, 1 / 60).x)
    const normal = advanceRaceCamera(initial, hints, { dynamicZoom: false, steering: 1, viewport: desktop }, 1 / 60)
    expect(normal.shake).toEqual({ x: 6, y: 3 })
    expect(normal.zoom).toBe(1.18)
  })

  it.each([
    { width: 1920, height: 1080 },
    { width: 2048, height: 1080 },
    { width: 2560, height: 1440 },
    { width: 3840, height: 2160 },
    { width: 7680, height: 4320 },
  ])('normalizes world coverage at $width × $height logical pixels', (viewport) => {
    const reference = { width: 1920, height: 1080 }
    const zoom = comfortCameraZoom(viewport)
    expect(viewport.height / zoom).toBeCloseTo(reference.height / comfortCameraZoom(reference), 8)
    expect(viewport.width / zoom).toBeCloseTo(
      viewport.width / viewport.height * reference.height / comfortCameraZoom(reference), 8)
  })

  it.each([{ width: 320, height: 640 }, { width: 1440, height: 900 }, { width: 2560, height: 1440 }, { width: 3840, height: 2160 }])(
    'keeps a recovered player visible in comfort mode at $width × $height',
    (viewport) => {
      const options = { comfortMode: true, dynamicZoom: false, steering: 0, viewport }
      const player = { x: 3000, y: -2400 }
      const next = advanceRaceCamera(createRaceCamera({ x: 0, y: 0, angle: 0 }, options), {
        target: player, preview: [player], roadAngle: Math.PI, upcomingCurve: 1, speed: 0, shake: 0,
      }, options, 1 / 60)
      const screen = screenPosition(player, next, viewport)
      expect(screen.x).toBeGreaterThanOrEqual(viewport.width * 0.2 - 0.001)
      expect(screen.x).toBeLessThanOrEqual(viewport.width * 0.8 + 0.001)
      expect(screen.y).toBeGreaterThanOrEqual(viewport.height * 0.2 - 0.001)
      expect(screen.y).toBeLessThanOrEqual(viewport.height * 0.8 + 0.001)
    },
  )

  it('keeps the player away from the screen edge when previewing a distant bend', () => {
    const viewport = { width: 320, height: 640 }
    const player = { x: 0, y: 0 }
    const camera = advanceRaceCamera(
      createRaceCamera({ ...player, angle: 0 }),
      { target: player, preview: [player, { x: 0, y: 1000 }], roadAngle: 0, upcomingCurve: 1, speed: 150, shake: 0 },
      { dynamicZoom: true, steering: 0, viewport },
      1,
    )
    const screen = screenPosition(player, camera, viewport)
    expect(screen.x).toBeGreaterThanOrEqual(viewport.width * 0.2)
    expect(screen.x).toBeLessThanOrEqual(viewport.width * 0.8)
  })

  it.each([true, false])(
    'keeps the player visible immediately after a distant recovery (dynamic zoom: %s)',
    (dynamicZoom) => {
      const viewport = { width: 320, height: 640 }
      const player = { x: 3000, y: -2400 }
      for (const angle of [0, Math.PI / 2, -Math.PI / 3]) {
        const camera = advanceRaceCamera(
          createRaceCamera({ x: 0, y: 0, angle }),
          { target: player, preview: [player], roadAngle: angle, upcomingCurve: 0, speed: 0, shake: 0 },
          { dynamicZoom, steering: 0, viewport },
          1 / 60,
        )
        const screen = screenPosition(player, camera, viewport)
        expect(screen.x).toBeGreaterThanOrEqual(viewport.width * 0.2 - 0.001)
        expect(screen.x).toBeLessThanOrEqual(viewport.width * 0.8 + 0.001)
        expect(screen.y).toBeGreaterThanOrEqual(viewport.height * 0.2 - 0.001)
        expect(screen.y).toBeLessThanOrEqual(viewport.height * 0.8 + 0.001)
      }
    },
  )

  it('caps camera rotation on abrupt route-heading discontinuities', () => {
    const camera = createRaceCamera({ x: 0, y: 0, angle: 0 })
    const next = advanceRaceCamera(
      camera,
      { target: { x: 100, y: 0 }, roadAngle: Math.PI, upcomingCurve: 1, speed: 250, shake: 0 },
      { dynamicZoom: true, steering: 1 },
      1 / 60,
    )
    expect(Math.abs(next.angle)).toBeLessThanOrEqual(2.3 / 60 + 0.00001)
  })

  it.each([
    { gate: 'heading', before: [0.1399, 0, 0], after: [0.1401, 0, 0] },
    { gate: 'steering', before: [0.1, 0.0799, 0], after: [0.1, 0.0801, 0] },
    { gate: 'curvature', before: [0.1, 0, 0.1999], after: [0.1, 0, 0.2001] },
  ] as const)('keeps angular velocity continuous across the old $gate activation threshold at 120 Hz', ({ before, after }) => {
    const camera = createRaceCamera({ x: 0, y: 0, angle: 0 })
    const dt = 1 / 120
    const velocity = ([roadAngle, steering, upcomingCurve]: readonly [number, number, number]) => advanceRaceCamera(camera, {
      target: { x: 120, y: 0 }, roadAngle, upcomingCurve, speed: 260, shake: 0,
    }, { dynamicZoom: true, steering }, dt).angle / dt
    expect(velocity(before)).toBeGreaterThan(0)
    expect(Math.abs(velocity(after) - velocity(before))).toBeLessThan(0.003)
  })

  it('settles toward the road without chasing tiny straight-line heading changes', () => {
    const initial = createRaceCamera({ x: 0, y: 0, angle: 0.13 })
    const hints = { target: { x: 120, y: 0 }, roadAngle: 0, upcomingCurve: 0, speed: 300, shake: 0 }
    const options = { dynamicZoom: true, steering: 0 }
    let camera = initial
    for (let frame = 0; frame < 240; frame++) {
      camera = advanceRaceCamera(camera, hints, options, 1 / 120)
    }
    expect(camera.angle).toBeGreaterThanOrEqual(0)
    expect(camera.angle).toBeLessThan(0.04)
    const aligned = { ...camera, angle: 0 }
    for (const roadAngle of [-0.01, 0.01]) {
      expect(advanceRaceCamera(aligned, { ...hints, roadAngle }, options, 1 / 120).angle).toBe(0)
    }
  })

  it('does not kick camera zoom on the physics tick where a preview point is added', () => {
    const path = buildRoadPath([
      { x: 0, y: 0, surface: 'street', curve: 'corner' },
      { x: 600, y: 0, surface: 'street', curve: 'corner' },
    ], EMPTY_TERRAIN)
    const state = { ...createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 }),
      phase: 'running' as const }
    const player = state.vehicles.find((vehicle) => vehicle.player)
    if (!player) throw new Error('Missing player fixture')
    const preview = [player, { x: player.x + 50, y: player.y }]
    const previous = { ...state, cameraHints: {
      ...state.cameraHints, roadAngle: 0, speed: 150, upcomingCurve: 0, preview,
    } }
    const current = { ...previous, cameraHints: {
      ...previous.cameraHints,
      preview: [...preview, { x: player.x + 500, y: player.y }],
    } }
    const options = { dynamicZoom: true, steering: 0, viewport: { width: 280, height: 280 } }
    const camera = createRaceCamera({ x: player.x, y: player.y, angle: 0 })
    const before = advanceRaceCamera(camera, previous.cameraHints, options, 1 / 60)
    const abrupt = advanceRaceCamera(camera, current.cameraHints, options, 1 / 60)
    const boundary = interpolateRaceState(previous, current, 0, new Set())
    const smooth = advanceRaceCamera(camera, boundary.cameraHints, options, 1 / 60)
    // A sample appearing at the edge of the look-ahead may change the target
    // zoom substantially, but not instantaneously at interpolation alpha=0.
    expect(abrupt.zoom).toBeLessThan(before.zoom)
    expect(smooth.zoom).toBeCloseTo(before.zoom, 8)
    expect(smooth.x).toBeCloseTo(before.x, 8)
    expect(smooth.y).toBeCloseTo(before.y, 8)
  })

  it('starts close enough for the player car to remain readable', () => {
    expect(createRaceCamera({ x: 0, y: 0, angle: 0 }).zoom).toBe(1.2)
  })

  it('smoothly follows position and rotates toward curved road headings', () => {
    const camera = createRaceCamera({ x: 0, y: 0, angle: 0 })
    const next = advanceRaceCamera(
      camera,
      {
        target: { x: 100, y: 50 },
        roadAngle: Math.PI / 2,
        upcomingCurve: 0.32,
        speed: 180,
        shake: 0,
      },
      { dynamicZoom: true, steering: 0.8 },
      0.1,
    )

    expect(next.x).toBeGreaterThan(0)
    expect(next.x).toBeLessThan(100)
    expect(next.angle).toBeGreaterThan(0)
    expect(next.angle).toBeLessThan(Math.PI / 2)
    expect(next.zoom).toBeGreaterThan(0.98)
  })

  it('uses a stable fixed zoom when dynamic zoom is disabled', () => {
    const camera = { ...createRaceCamera({ x: 0, y: 0, angle: 0 }), zoom: 0.9 }
    const next = advanceRaceCamera(
      camera,
      {
        target: { x: 0, y: 0 },
        roadAngle: 0,
        upcomingCurve: 0,
        speed: 300,
        shake: 0,
      },
      { dynamicZoom: false, steering: 0 },
      1,
    )

    expect(next.zoom).toBeCloseTo(1.18, 2)
    expect(next.angle).toBe(0)
  })

  it('keeps the car readable on a high-speed straight', () => {
    let camera = createRaceCamera({ x: 0, y: 0, angle: 0 })
    for (let frame = 0; frame < 12; frame += 1) {
      camera = advanceRaceCamera(
        camera,
        {
          target: { x: 0, y: 0 },
          roadAngle: 0,
          upcomingCurve: 0,
          speed: 300,
          shake: 0,
        },
        { dynamicZoom: true, steering: 0 },
        0.5,
      )
    }

    expect(camera.zoom).toBeGreaterThanOrEqual(1.15)
  })

  it('moves closer for corners without losing the closer straight framing', () => {
    let straight = createRaceCamera({ x: 0, y: 0, angle: 0 })
    let corner = createRaceCamera({ x: 0, y: 0, angle: 0 })
    for (let frame = 0; frame < 20; frame += 1) {
      straight = advanceRaceCamera(
        straight,
        {
          target: { x: 0, y: 0 },
          roadAngle: 0,
          upcomingCurve: 0,
          speed: 220,
          shake: 0,
        },
        { dynamicZoom: true, steering: 0 },
        0.25,
      )
      corner = advanceRaceCamera(
        corner,
        {
          target: { x: 0, y: 0 },
          roadAngle: 0.35,
          upcomingCurve: 0.4,
          speed: 220,
          shake: 0,
        },
        { dynamicZoom: true, steering: 0.5 },
        0.25,
      )
    }

    expect(straight.zoom).toBeGreaterThanOrEqual(1.16)
    expect(corner.zoom).toBeGreaterThan(straight.zoom)
    expect(corner.zoom).toBeGreaterThanOrEqual(1.24)
  })

  it('frames the side of a fast approach where the road turns on a narrow phone', () => {
    const path = buildRoadPath([
      { x: -300, y: 0, surface: 'street', curve: 'corner' },
      { x: 110, y: 0, surface: 'street', curve: 'corner' },
      { x: 110, y: 380, surface: 'street', curve: 'corner' },
    ], EMPTY_TERRAIN)
    const player = createRace({ path, playerCar: 'blue', difficulty: 'normal', laps: 1 }).vehicles[0]
    const approach = nearestPathPoint(path, { x: 70, y: 0 })
    if (!player || !approach) throw new Error('Missing corner approach fixture')
    const car = {
      ...player, x: 70, y: 0, speed: 300, angle: 0,
      pathIndex: approach.index, pathDistance: approach.point.distance,
    }
    const hints = buildRaceCameraHints(path, car)
    const options = { dynamicZoom: true, steering: 0 }
    const camera = createRaceCamera(car)
    const phone = advanceRaceCamera(camera, hints, {
      ...options, viewport: { width: 320, height: 640 },
    }, 1)
    const wide = advanceRaceCamera(camera, hints, {
      ...options, viewport: { width: 800, height: 640 },
    }, 1)

    expect(phone.y).toBeGreaterThan(40)
    expect(phone.zoom).toBeLessThan(wide.zoom)
    expect(phone.zoom).toBeGreaterThan(1)
  })
})
