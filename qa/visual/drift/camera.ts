import type { RaceVehicle } from '@/domain/race/raceState'
import type { RoadPath } from '@/domain/track/pathBuilder'
import type { DriftRun } from '@/domain/race/driftRun'
import { wrapAngleRadians } from '@/domain/geometry/math'
import { advanceRaceCamera, createRaceCamera, raceCameraRotation, raceCameraView } from '@/phaser/camera/raceCamera'
import { TAU } from '@/domain/config'
import { HALF, LOT } from '@/domain/race/driftLayouts'
import { context, lot, trace } from '@/presentation/driftLot'

const BODY = { length: 38, axle: 11, halfTrack: 7, shadow: { y: 2, length: 21, height: .56 } }
const POINTER = { tip: 98, tail: 60, notch: 40 }
const TIRES = { markingSlip: 22, memory: 300 }
const CAMERA = { maxDensity: 2, followSpeed: 20, cullMargin: 15 }

type Pose = Pick<RaceVehicle, 'x' | 'y' | 'angle'>

function pose(from: Pose, to: Pose, alpha: number): Pose {
  return { x: from.x + (to.x - from.x) * alpha, y: from.y + (to.y - from.y) * alpha,
    angle: from.angle + wrapAngleRadians(to.angle - from.angle) * alpha }
}

function paintCar(ctx: CanvasRenderingContext2D, car: HTMLImageElement, driver: Pose) {
  ctx.save()
  ctx.translate(driver.x, driver.y)
  ctx.rotate(driver.angle)
  const height = BODY.length * car.naturalHeight / car.naturalWidth
  ctx.fillStyle = '#090e17b0'
  ctx.beginPath()
  ctx.ellipse(-1, BODY.shadow.y, BODY.shadow.length, height * BODY.shadow.height, 0, 0, TAU)
  ctx.fill()
  ctx.drawImage(car, -BODY.length * HALF, -height * HALF, BODY.length, height)
  ctx.restore()
}

function minimap(map: HTMLCanvasElement, path: RoadPath) {
  const ctx = context(map)
  const line = trace(path.points, path.closed)
  return (driver: Pose) => {
    ctx.clearRect(0, 0, map.width, map.height)
    ctx.save()
    ctx.scale(map.width / LOT.width, map.height / LOT.height)
    ctx.lineWidth = 74
    ctx.strokeStyle = '#081320cd'
    ctx.stroke(line)
    ctx.lineWidth = 32
    ctx.strokeStyle = '#fff'
    ctx.stroke(line)
    ctx.translate(driver.x, driver.y)
    ctx.rotate(driver.angle)
    ctx.fillStyle = '#ff762e'
    ctx.lineWidth = 18
    ctx.beginPath()
    ctx.moveTo(POINTER.tip, 0)
    ctx.lineTo(-POINTER.tail, -POINTER.tail)
    ctx.lineTo(-POINTER.notch, 0)
    ctx.lineTo(-POINTER.tail, POINTER.tail)
    ctx.closePath()
    ctx.stroke()
    ctx.fill()
    ctx.restore()
  }
}

function paintRubber(ctx: CanvasRenderingContext2D, marks: readonly (Pose | null)[]) {
  ctx.strokeStyle = '#0d101899'
  ctx.lineWidth = 2.5
  ctx.beginPath()
  for (const side of [-BODY.halfTrack, BODY.halfTrack]) {
    let connected = false
    for (const mark of marks) {
      if (!mark) { connected = false; continue }
      const x = mark.x - BODY.axle * Math.cos(mark.angle) - side * Math.sin(mark.angle)
      const y = mark.y - BODY.axle * Math.sin(mark.angle) + side * Math.cos(mark.angle)
      if (connected) ctx.lineTo(x, y)
      else ctx.moveTo(x, y)
      connected = true
    }
  }
  ctx.stroke()
}

export function stage(target: { canvas: HTMLCanvasElement; map: HTMLCanvasElement }, surface: CanvasPattern,
  car: HTMLImageElement, path: RoadPath, initial: DriftRun) {
  const { canvas, map } = target
  const ctx = context(canvas)
  const drawMap = minimap(map, path)
  const ground = lot(path, initial.course, surface)
  const marks: (Pose | null)[] = []
  let camera = createRaceCamera(pose(initial.driver, initial.driver, 1))
  let previous: Pose = initial.driver

  function tick(before: DriftRun, run: DriftRun) {
    previous = before.driver
    const { x, y, angle, slip } = run.driver
    if (slip > TIRES.markingSlip) marks.push({ x, y, angle })
    else if (marks.at(-1)) marks.push(null)
    if (marks.length > TIRES.memory) marks.shift()
  }

  function render(run: DriftRun, alpha: number, steering: number, dt: number) {
    const viewport = { width: window.innerWidth, height: window.innerHeight }
    const { width, height } = viewport
    const scale = Math.min(CAMERA.maxDensity, window.devicePixelRatio)
    if (canvas.width !== Math.round(width * scale)) canvas.width = Math.round(width * scale)
    if (canvas.height !== Math.round(height * scale)) canvas.height = Math.round(height * scale)
    const driver = pose(previous, run.driver, alpha)
    const { vx, vy, speed } = run.driver
    const roadAngle = speed > CAMERA.followSpeed ? Math.atan2(vy, vx) : driver.angle
    camera = advanceRaceCamera(camera, { target: driver, roadAngle, speed, upcomingCurve: 0, shake: 0 },
      { dynamicZoom: true, viewport, steering }, dt)
    const view = raceCameraView(camera, driver, { ...viewport, dynamicZoom: true, countdown: 0 })
    ctx.setTransform(scale, 0, 0, scale, canvas.width * HALF, canvas.height * HALF)
    ctx.rotate(raceCameraRotation(camera.angle))
    ctx.scale(view.zoom, view.zoom)
    ctx.translate(-view.x, -view.y)
    ground(ctx, view, Math.hypot(width, height) * HALF / view.zoom + CAMERA.cullMargin)
    paintRubber(ctx, marks)
    paintCar(ctx, car, driver)
    drawMap(driver)
  }

  return { tick, render, recover(driver: Pose) {
    previous = driver
    camera = createRaceCamera(pose(driver, driver, 1))
    marks.push(null)
  } }
}
