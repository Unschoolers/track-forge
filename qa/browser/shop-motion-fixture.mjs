import Phaser from 'phaser'
import { advanceRaceEffects, createRaceEffectsState } from '../../src/domain/race/effects.ts'
import { loadVehicleBitmapArt } from '../../src/presentation/vehicleBitmapArt.ts'
import { NativeRaceParticles } from '../../src/phaser/rendering/nativeRaceParticles.ts'
import { playerTireColors } from '../../src/phaser/rendering/playerTireColors.ts'
import { renderRaceEffects } from '../../src/phaser/rendering/raceEffectsRenderer.ts'
import { VehicleSpriteRenderer } from '../../src/phaser/rendering/vehicleSpriteRenderer.ts'

const WIDTH = 390
const HEIGHT = 500
const ZOOM = 2
const STEP = 1 / 60
const CHASSIS = 'blue'
const LANES = [
  { x: 42, streaks: 'gold', smoke: 'magenta' },
  { x: 137, streaks: 'blue', smoke: 'black' },
]

function driftPose(lane, tick) {
  const phase = tick * .095
  return {
    id: 'player', car: CHASSIS, player: true,
    x: lane.x + 12 * Math.sin(phase), y: 211 - tick * 2.7,
    angle: -Math.PI / 2 + .52 + .18 * Math.sin(phase),
    vx: 12 * .095 * Math.cos(phase) / STEP, vy: -2.7 / STEP,
    speed: 170, slip: 60, pathIndex: tick, braking: false,
    grounded: true, currentSurface: 'street', finishedAt: null,
  }
}

function drawCourse(scene) {
  scene.add.graphics()
    .fillStyle(0x303030).fillRect(4, 0, 187, 250)
    .lineStyle(.6, 0x626262).lineBetween(4, 0, 4, 250).lineBetween(191, 0, 191, 250)
  const divider = scene.add.graphics().lineStyle(.7, 0x767676)
  for (let y = 0; y < 250; y += 16) divider.lineBetween(97.5, y, 97.5, y + 7)
}

function createLane(scene, lane) {
  return {
    lane,
    colors: playerTireColors('player', { car: CHASSIS, streaks: lane.streaks, smoke: lane.smoke }),
    state: createRaceEffectsState(),
    marks: scene.add.graphics().setDepth(1),
    smoke: new NativeRaceParticles(scene, 2),
  }
}

function drawTick(lanes, sprites, tick) {
  sprites.beginFrame(STEP, true)
  for (const lane of lanes) {
    const pose = driftPose(lane.lane, tick)
    lane.state = advanceRaceEffects(lane.state, [pose], [], STEP, { tick, random: { next: () => .5 } })
    lane.marks.clear()
    renderRaceEffects(lane.marks, lane.state, { nativeParticles: true, tireColors: lane.colors })
    lane.smoke.render(lane.state, tick * STEP, lane.colors)
    if (!sprites.drawPlayer(CHASSIS, pose.x, pose.y, { angle: pose.angle, scaleX: 1, scaleY: 1, depth: 3, speed: pose.speed })) {
      throw new Error('Blue vehicle artwork is unavailable')
    }
  }
  sprites.endFrame()
}

function readTrailColors(gl, tick, index) {
  // Read the road behind the car. The car, neutral road divider and labels are outside this crop.
  const pose = driftPose(LANES[index], tick)
  const top = Math.ceil((pose.y + 24) * ZOOM)
  const height = HEIGHT - top - 12
  const width = WIDTH / 2 - 24
  const pixels = new Uint8Array(width * height * 4)
  gl.readPixels(12 + index * WIDTH / 2, 12, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels)
  const colors = { gold: 0, magenta: 0, blue: 0, green: 0 }
  for (let i = 0; i < pixels.length; i += 4) {
    const r = pixels[i]
    const g = pixels[i + 1]
    const b = pixels[i + 2]
    if (r - b > 16 && g - b > 12) colors.gold++
    if (r - g > 7 && b - g > 7) colors.magenta++
    if (b - r > 16 && b - g > 12) colors.blue++
    if (g - r > 7 && g - b > 7) colors.green++
  }
  return colors
}

function readFrame(gl, lanes, tick) {
  return lanes.map(({ lane, state }, index) => ({
    y: driftPose(lane, tick).y,
    marks: state.skids.length,
    // Emission #4 is born at tick 20 and still live at both sampled ticks.
    puff: state.particles.find(particle => particle.emissionId === 4),
    colors: readTrailColors(gl, tick, index),
  }))
}

function mountScene(scene) {
  scene.cameras.main.setZoom(ZOOM).centerOn(WIDTH / (2 * ZOOM), HEIGHT / (2 * ZOOM))
  drawCourse(scene)
  const lanes = LANES.map(lane => createLane(scene, lane))
  const sprites = new VehicleSpriteRenderer(scene)
  let tick = 0
  return (targetTick) => {
    while (tick < targetTick) drawTick(lanes, sprites, ++tick)
    return new Promise((resolve, reject) => {
      scene.game.events.once(Phaser.Core.Events.POST_RENDER, () => {
        try {
          resolve(readFrame(scene.game.renderer.gl, lanes, tick))
        } catch (error) { reject(error) }
      })
    })
  }
}

export async function mountShopMotion() {
  await loadVehicleBitmapArt()
  return new Promise((resolve, reject) => {
    new Phaser.Game({
      type: Phaser.WEBGL, width: WIDTH, height: HEIGHT, parent: 'race-fixture',
      backgroundColor: '#1d1d1d', banner: false, audio: { noAudio: true },
      scene: {
        create() {
          try { resolve(mountScene(this)) } catch (error) { reject(error) }
        },
      },
    })
  })
}
