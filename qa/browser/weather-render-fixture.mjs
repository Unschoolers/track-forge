// Vite-served browser fixture: exercises the installed Phaser and the actual
// production fragment source, not a reimplementation of the GPU equation.
import Phaser from 'phaser'
import { wetRoadFragment } from '../../src/phaser/rendering/wetRoadShader.ts'
import { createWetLampReflectionTexture } from '../../src/phaser/rendering/wetLampReflectionTexture.ts'
import { FallingPrecipitation } from '../../src/phaser/rendering/fallingRain.ts'
import { createSnowTrackSurface } from '../../src/phaser/rendering/snowTrackSurface.ts'
import { applyMaterial } from '../../src/presentation/surfaceMaterial.ts'
import { PuddleSpray, WheelMaterialSpray } from '../../src/phaser/rendering/puddleSpray.ts'
import { buildTrackGeometry } from '../../src/domain/track/trackGeometry.ts'

function makeTextures(scene) {
  const mask = scene.textures.createCanvas('test-road-mask', 200, 200)
  mask.context.fillStyle = 'rgb(128,255,255)'
  mask.context.fillRect(0, 0, 200, 200)
  // A deliberately asymmetric gap verifies the mask was not flipped along
  // with world coordinates.
  mask.context.clearRect(160, 0, 40, 100)
  mask.refresh()
  const normals = scene.textures.createCanvas('test-road-normals', 768, 256)
  normals.context.fillStyle = 'rgb(128,128,255)'
  normals.context.fillRect(0, 0, 768, 256)
  normals.refresh()
  const reflection = scene.textures.createCanvas('test-scenery-reflection', 200, 200)
  reflection.context.fillStyle = 'rgb(0,255,0)'
  reflection.context.fillRect(20, 20, 40, 40)
  reflection.context.fillRect(160, 0, 40, 100)
  reflection.refresh()
}

function sample(gl, x, y) {
  const pixel = new Uint8Array(4)
  gl.readPixels(x, 199 - y, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel)
  return Array.from(pixel)
}

function verifyNativeRain(scene) {
  const rain = new FallingPrecipitation(scene, 1, 'high', true, 'rain')
  const snow = new FallingPrecipitation(scene, 1, 'high', true, 'snow')
  const geometry = buildTrackGeometry({ routeKind: 'point-to-point', terrain: { cellSize: 32, cells: [] },
    points: [{ x: -300, y: 0, surface: 'street' }, { x: 300, y: 0, surface: 'street' }] })
  const spray = new PuddleSpray(scene, geometry, 'high', false)
  const powder = new WheelMaterialSpray(scene, geometry, 'high', false, { kind: 'snow', coverage: () => 1 })
  const car = { id: 'fixture', player: true, x: 0, y: 0, angle: 0, speed: 240, slip: 40, grounded: true,
    currentSurface: 'street', pathIndex: 50, structureRunId: null, finishedAt: null }
  const previous = Math.random
  let randomCalls = 0
  let randomStack = null
  Math.random = () => {
    randomCalls++
    if (randomStack === null) randomStack = new Error('Unexpected global RNG draw from rain').stack
    return .5
  }
  try {
    // Synchronous instrumentation only: no other simulation frame or
    // asynchronous scene work can execute while the spy is installed.
    rain.render(scene.cameras.main, 1, 0, 0)
    rain.render(scene.cameras.main, 1, 0, .1)
    rain.render(scene.cameras.main, 1, 0, .1)
    snow.render(scene.cameras.main, 1, 0, 0)
    snow.render(scene.cameras.main, 1, 0, .1)
    snow.render(scene.cameras.main, 1, 0, .1)
    spray.render([car], .1)
    spray.render([car], .1)
    powder.render([car], .1)
    powder.render([car], .1)
    return { randomCalls, randomStack }
  } finally {
    Math.random = previous
    rain.destroy()
    snow.destroy()
    spray.destroy()
    powder.destroy()
  }
}

function verifySurfaceMaterials(snowImage) {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const context = canvas.getContext('2d')
  context.fillStyle = '#284830'
  context.fillRect(32, 32, 64, 64)
  context.globalCompositeOperation = 'source-atop'
  const area = { x: 0, y: 0, width: 128, height: 128 }
  const options = { night: false, surface: 'prop', snowImage }
  applyMaterial(context, 'snow', area, options)
  const pixels = context.getImageData(0, 0, 128, 128).data
  let snowyPixels = 0
  let transparentPixels = 0
  for (let i = 0; i < pixels.length; i += 4) {
    if (pixels[i + 3] === 0) transparentPixels++
    if (pixels[i] > 170 && pixels[i + 3] === 255) snowyPixels++
  }
  context.globalCompositeOperation = 'source-over'
  context.clearRect(0, 0, 128, 128)
  context.fillStyle = '#284830'
  context.fillRect(32, 32, 64, 64)
  context.globalCompositeOperation = 'source-atop'
  applyMaterial(context, 'wet', area, options)
  return { snowyPixels, transparentPixels, wetPixel: Array.from(context.getImageData(64, 64, 1, 1).data),
    wetOutside: Array.from(context.getImageData(0, 0, 1, 1).data) }
}

// Use a completely transparent atlas to isolate the procedural base. A
// stamp-only implementation cannot pass these pixel-coverage assertions.
function verifySnowBase(snowImage) {
  const empty = document.createElement('canvas')
  empty.width = snowImage.naturalWidth
  empty.height = snowImage.naturalHeight
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 256
  const context = canvas.getContext('2d')
  const area = { x: 0, y: 0, width: 256, height: 256 }
  context.fillStyle = '#284830'
  context.fillRect(64, 64, 128, 128)
  context.globalCompositeOperation = 'source-atop'
  applyMaterial(context, 'snow', area, { night: false, surface: 'prop', snowImage: empty })
  const prop = context.getImageData(0, 0, 256, 256).data
  let propSnow = 0
  let propTransparent = 0
  for (let i = 0; i < prop.length; i += 4) {
    if (prop[i] > 150 && prop[i + 3] === 255) propSnow++
    if (prop[i + 3] === 0) propTransparent++
  }
  context.globalCompositeOperation = 'source-over'
  context.clearRect(0, 0, 256, 256)
  applyMaterial(context, 'snow', area, { night: false, surface: 'ground', snowImage: empty })
  const ground = context.getImageData(0, 0, 256, 256).data
  let groundSnow = 0
  for (let i = 3; i < ground.length; i += 4) {
    if (ground[i] > 128) groundSnow++
  }
  // Independent tile variants must have identical edge pixels even with the real artwork.
  const edges = []
  let actualGroundSnow = 256 * 256
  let texturedGroundPixels = 256 * 256
  for (let variant = 0; variant < 8; variant++) {
    context.clearRect(0, 0, 256, 256)
    applyMaterial(context, 'snow', area, { night: false, surface: 'ground', snowImage, seed: 0x61c88647 + variant })
    const pixels = context.getImageData(0, 0, 256, 256).data
    const { edge, covered, textured } = measureGroundTile(pixels, ground)
    edges.push(edge.join(','))
    actualGroundSnow = Math.min(actualGroundSnow, covered)
    texturedGroundPixels = Math.min(texturedGroundPixels, textured)
  }
  return { propSnow, propTransparent, groundSnow, actualGroundSnow, texturedGroundPixels, snowEdgesMatch: new Set(edges).size === 1 }
}

function measureGroundTile(pixels, ground) {
  const edge = []
  let covered = 0
  let textured = 0
  for (let y = 0; y < 256; y++) for (let x = 0; x < 256; x++) {
    const i = (y * 256 + x) * 4
    if (pixels[i + 3] >= 200) covered++
    if (pixels[i + 3] - ground[i + 3] >= 12) textured++
    if (x === 0 || y === 0 || x === 255 || y === 255) edge.push(...pixels.slice(i, i + 4))
  }
  return { edge, covered, textured }
}

function makeSnowTrackFixture(scene) {
  const origin = { x: 0, y: 0 }
  const fresh = createSnowTrackSurface(scene, 'test-snow-fresh', 32, { size: 32, origin, night: false })
  const stale = { from: { x: 4, y: 5 }, to: { x: 28, y: 5 }, width: 3, strength: .45 }
  fresh.paint(stale)
  fresh.flush()
  fresh.release()
  const reused = createSnowTrackSurface(scene, 'test-snow-reused', 32, { size: 32, origin, night: false })
  const faded = createSnowTrackSurface(scene, 'test-snow-faded', 32, { size: 32, origin, night: false })
  const segment = { from: { x: 4, y: 16 }, to: { x: 28, y: 16 }, width: 4, strength: .45 }
  reused.paint(segment)
  reused.flush()
  faded.paint(segment)
  faded.fade()
  faded.flush()
  scene.add.graphics().setDepth(100).fillStyle(0x000000).fillRect(0, 0, 64, 32)
  const first = scene.add.image(0, 0, reused.key).setOrigin(0).setDepth(101)
  const second = scene.add.image(32, 0, faded.key).setOrigin(0).setDepth(101)
  return () => { first.destroy(); second.destroy(); reused.release(); faded.release() }
}

const LAMP_POINTS = [[44, 45], [100, 50], [112, 160]]

function readLampFrame(scene) {
  return new Promise(resolve => scene.game.events.once(Phaser.Core.Events.POST_RENDER, () => {
    const gl = scene.game.renderer.gl
    return resolve({ lights: LAMP_POINTS.map(([x, y]) => sample(gl, x, y)), mirror: sample(gl, 44, 155), gap: sample(gl, 180, 40) })
  }))
}

function addNightLampShader(scene, frame, lampKey) {
  const textures = ['test-road-mask', 'test-road-normals']
  if (lampKey) textures.push(lampKey)
  return scene.add.shader({
    name: lampKey ? 'test-baked-night-lamps' : 'test-unlit-night-road',
    fragmentSource: wetRoadFragment(false, 1, false, 'grass', { night: true, lampReflection: !!lampKey }),
    setupUniforms: set => {
      set('roadMask', 0); set('roadNormals', 1)
      if (lampKey) set('lampReflection', 2)
      set('worldOrigin', [0, 0]); set('worldExtent', [200, 200])
      set('viewAxis', frame.axis); set('time', 0)
      set('wetness', 1); set('flash', 0); set('light0', frame.vehicle)
    },
  }, 100, 100, 200, 200, textures)
}

async function verifyBakedLampRendering(scene) {
  const lamps = [...LAMP_POINTS, [180, 40]].map(([x, y]) => ({
    fixture: { x: x - 12.4, y }, center: { x: x + 7.6, y }, angle: 0,
    radius: 46, intensity: .12, bridge: false,
  }))
  const plan = { origin: { x: 0, y: 0 }, extent: { x: 200, y: 200 }, width: 200, height: 200 }
  const key = createWetLampReflectionTexture(scene, 'test-lamp-reflection', plan, lamps, 512)
  if (!key) throw new Error('Missing baked lamp fixture texture')
  const frame = { axis: [0, 1], vehicle: [0, 170, 39, -.95] }
  const baseline = addNightLampShader(scene, frame)
  const unlit = await readLampFrame(scene)
  baseline.destroy()
  const baked = addNightLampShader(scene, frame, key)
  const lit = await readLampFrame(scene)
  frame.axis = [1, 0]
  frame.vehicle = [180, 160, 39, -.95]
  const moved = await readLampFrame(scene)
  baked.destroy()
  scene.textures.remove(key)
  return { lampUnlit: unlit, lampLit: lit, lampMoved: moved }
}

export async function verifyStormRendering() {
  const snowImage = new Image()
  snowImage.src = '/src/assets/weather/snow-piles.webp'
  await snowImage.decode()
  const parent = document.createElement('div')
  document.body.append(parent)
  let game
  try {
    return await new Promise((resolve, reject) => {
      game = new Phaser.Game({
        type: Phaser.WEBGL, width: 200, height: 200, parent,
        backgroundColor: '#000000', banner: false, audio: { noAudio: true },
        scene: {
          create() {
            try {
              makeTextures(this)
              const dayShader = this.add.shader({
                name: 'test-wet-road-orientation',
                fragmentSource: wetRoadFragment(false, 1, true),
                setupUniforms: set => {
                  set('roadMask', 0); set('roadNormals', 1); set('sceneryReflection', 2)
                  set('worldOrigin', [0, 0]); set('worldExtent', [200, 200])
                  set('viewAxis', [0, 1]); set('time', 0)
                  set('wetness', 1); set('flash', 0)
                  set('light0', [100, 40, 39, -.95])
                },
              }, 100, 100, 200, 200, ['test-road-mask', 'test-road-normals', 'test-scenery-reflection'])
              const releaseSnowTracks = makeSnowTrackFixture(this)
              this.game.events.once(Phaser.Core.Events.POST_RENDER, () => {
                try {
                  const gl = this.game.renderer.gl
                  const result = {
                    snowTrailFresh: sample(gl, 16, 16),
                    snowTrailFaded: sample(gl, 48, 16),
                    snowTrailCleared: sample(gl, 16, 5),
                    near: sample(gl, 100, 40),
                    scenery: sample(gl, 40, 40),
                    sceneryMirror: sample(gl, 40, 160),
                    mirrored: sample(gl, 100, 160),
                    maskGap: sample(gl, 180, 40),
                    maskRoad: sample(gl, 180, 160),
                    ...verifyNativeRain(this),
                    ...verifySurfaceMaterials(snowImage),
                    ...verifySnowBase(snowImage),
                  }
                  releaseSnowTracks()
                  dayShader.destroy()
                  verifyBakedLampRendering(this).then(lamps => resolve({ ...result, ...lamps }), reject)
                } catch (error) { reject(error) }
              })
            } catch (error) { reject(error) }
          },
        },
      })
    })
  } finally {
    game?.destroy(true)
    parent.remove()
  }
}
