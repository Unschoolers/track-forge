import Phaser from 'phaser'
import { parseSharedTrackImport } from '@/application/library/trackImport'
import type { Track } from '@/domain/model'
import { activeTexturePaint } from '@/domain/track/environmentAppearance'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { buildTrackGeometry, type TrackGeometry } from '@/domain/track/trackGeometry'
import { RACE_CAMERA_TUNING } from '@/phaser/camera/raceCamera'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import { graphicsPixelRatio } from '@/phaser/rendering/graphicsQuality'
import { terrainVisibilityWindow } from '@/phaser/rendering/raceTerrainChunks'
import { raceTerrainEffects } from '@/phaser/rendering/raceTerrainEffects'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'
import { stabilizeTextureIndex } from '@/phaser/rendering/textureIndex'
import { renderRaceTrackGeometryBase } from '@/phaser/rendering/trackRenderer'
import { renderTrees } from '@/phaser/rendering/treeRenderer'
import { VehicleSpriteRenderer } from '@/phaser/rendering/vehicleSpriteRenderer'
import type { TerrainRates } from '@/phaser/rendering/terrainElevation'
import { groundViewportBounds, type WorldBounds } from '@/presentation/environments/groundTexture'
import { loadEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { loadSceneryBitmapArt } from '@/presentation/environments/sceneryBitmapArt'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { loadVehicleBitmapArt } from '@/presentation/vehicleBitmapArt'

const DEVICE_RATIO = 2
const RATIO = graphicsPixelRatio('medium', DEVICE_RATIO)
const HALF = .5
const SECOND = 1000
const CAPTURE_FPS = 30
const FRAME = { width: 336, height: 632, close: 1.52, lookAhead: 6, step: SECOND / CAPTURE_FPS }
const SHADOW = { width: 20, length: 37, fill: 0x080918, alpha: .54, offset: 1.5 }
const KEY = 'depth'
export interface Course {
  track: Track
  geometry: TrackGeometry
}
export interface Shot {
  environment: TrackEnvironmentId
  rates: TerrainRates
  night: boolean
}

export async function readCourse(content: string): Promise<Course> {
  const parsed = await parseSharedTrackImport(content)
  if (!parsed.ok) throw new Error(parsed.message)
  const track = parsed.track
  return { track, geometry: buildTrackGeometry(track) }
}

export function lowerCourse({ track }: Course): Course {
  const cells = track.terrain.cells.map(({ column, row, kind }) => ({ column, row, kind }))
  const lower = { ...track, terrain: { ...track.terrain, cells } }
  return { track: lower, geometry: buildTrackGeometry(lower) }
}

function sample({ path }: TrackGeometry, distance: number) {
  const points = path.points
  let left = 0, right = points.length
  while (right - left > 1) {
    const index = Math.floor((left + right) * HALF)
    if (Number(points[index]?.distance) > distance) right = index
    else left = index
  }
  const a = points[left], b = points[right] ?? (path.closed ? points[0] : points[left])
  if (!a || !b) throw new Error('Missing road sample')
  const end = points[right]?.distance ?? path.totalLength
  const t = end > a.distance ? (distance - a.distance) / (end - a.distance) : 0
  const dx = b.x - a.x, dy = b.y - a.y
  return { x: a.x + dx * t, y: a.y + dy * t, angle: -Math.atan2(dy, dx) - Math.PI * HALF }
}

function camera(scene: Phaser.Scene, car: ReturnType<typeof sample>, close: boolean) {
  const zoom = close ? FRAME.close : RACE_CAMERA_TUNING.normalStraightZoom
  const lead = FRAME.height / FRAME.lookAhead / zoom
  const centerX = car.x - Math.sin(car.angle) * lead, centerY = car.y - Math.cos(car.angle) * lead
  scene.cameras.main.setZoom(zoom * RATIO).setRotation(car.angle).centerOn(centerX, centerY)
  return { centerX, centerY, width: FRAME.width, height: FRAME.height, zoom, rotation: car.angle, minimumZoom: RACE_CAMERA_TUNING.minimumZoom }
}

function vehicle(scene: Phaser.Scene) {
  const cars = new VehicleSpriteRenderer(scene, undefined, undefined, { renderPixelRatio: RATIO })
  const shadow = scene.add.ellipse(0, 0, SHADOW.width, SHADOW.length, SHADOW.fill, SHADOW.alpha).setDepth(WORLD_RENDER_DEPTH.vehicleShadow)
  return ({ x, y, angle }: ReturnType<typeof sample>) => {
    shadow.setPosition(x + SHADOW.offset, y + SHADOW.offset).setRotation(-angle)
    cars.beginFrame()
    const drawn = cars.drawPlayer('blue', x, y, { angle: -Math.PI * HALF - angle,
      scaleX: VEHICLE_VISUAL_SCALE, scaleY: VEHICLE_VISUAL_SCALE, depth: WORLD_RENDER_DEPTH.lowerVehicle })
    if (!drawn) throw new Error('Vehicle artwork unavailable')
    cars.endFrame()
  }
}

function setup(scene: Phaser.Scene, { track, geometry }: Course, { night, environment, rates }: Shot) {
  const road = renderRaceTrackGeometryBase(scene, geometry, night, environment, { track, motion: true, rates })
  const elevation = road?.bitmap?.elevation
  if (!road || !elevation) throw new Error('Choose a track with hills and enable WebGL.')
  const ground = new GroundTextureRenderer(scene, false, undefined, 'none', scene.textures)
  const paint = activeTexturePaint(track)
  const effects = raceTerrainEffects(scene, geometry, { environment, night, sun: !night, surface: 'none', animate: true, elevation })
  const trees = renderTrees(scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery), track.trees, night, {
    terrainSurface: geometry.path.terrainSurface, environment, staticGpuBatch: true,
    canopyGraphics: scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery), elevation,
  })
  const props = new SceneryRenderer(scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.environmentScenery),
    undefined, scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery))
  props.elevation = elevation
  const drawCar = vehicle(scene)
  let window: WorldBounds | undefined
  scene.events.once('shutdown', () => {
    effects?.destroy()
    ground.destroy()
    props.destroy()
  })
  return (distance: number, close: boolean, time: number) => {
    const car = sample(geometry, distance)
    const view = camera(scene, car, close)
    drawCar(car)
    ground.render(view, night, environment, false, paint)
    const next = terrainVisibilityWindow(groundViewportBounds(view), window)
    if (next) {
      window = next
      effects?.updateWindow(next)
      road(view, next)
    } else road.refresh?.(view, window)
    trees?.(view)
    props.render(view, environment, track.scenery ?? [], night)
    effects?.render(time / SECOND, car.angle)
    scene.game.step(time, FRAME.step)
    return view
  }
}

export async function openStage(parent: HTMLElement) {
  await Promise.all([loadVehicleBitmapArt(), loadEnvironmentBitmapArt(), loadSceneryBitmapArt()])
  const game = await new Promise<Phaser.Game>(resolve => {
    new Phaser.Game({
      parent, width: FRAME.width * RATIO, height: FRAME.height * RATIO, type: Phaser.WEBGL,
      audio: { noAudio: true }, render: { preserveDrawingBuffer: true, roundPixels: false },
      scene: { create(this: Phaser.Scene) { stabilizeTextureIndex(this.renderer); resolve(this.game) } },
    })
  })
  game.loop.stop()
  let draw: ReturnType<typeof setup> | undefined
  return {
    canvas: game.canvas,
    load(course: Course, shot: Shot) {
      draw = undefined
      if (game.scene.getScene(KEY)) game.scene.stop(KEY).remove(KEY)
      const scene = game.scene.add(KEY, new Phaser.Scene(KEY), true)
      if (!scene) throw new Error('Preview scene unavailable')
      draw = setup(scene, course, shot)
    },
    render(distance: number, close: boolean, time: number) {
      if (!draw) throw new Error('Open a course first')
      return draw(distance, close, time)
    },
  }
}
