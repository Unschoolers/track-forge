import Phaser from 'phaser'
import type { StudioContent, StudioLightAnchors } from '@/domain/contentStudio/catalog'
import { asTrackId } from '@/domain/model'
import { VINTAGE_SKIN_ID, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import { getTrackEnvironment } from '@/presentation/environments'
import { getVehicleBitmap, type vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { VehicleSpriteRenderer } from '@/phaser/rendering/vehicleSpriteRenderer'
import { NightBeamRenderer, renderNightLights } from '@/phaser/rendering/nightRenderer'
import { transformVehicleLights } from '@/phaser/rendering/vehicleRenderer'
import { RaceSun, raceSunConfig } from '@/phaser/rendering/raceSun'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import { renderTrackGeometry } from '@/phaser/rendering/trackRenderer'

function renderGround(scene: Phaser.Scene, point: { x: number; y: number }, night: boolean, environment: ReturnType<typeof normalizeTrackEnvironmentId>, sun?: RaceSun) {
  const before = new Set(scene.children.list)
  const ground = new GroundTextureRenderer(scene, false, night ? undefined : sun)
  ground.render({ centerX: point.x, centerY: point.y, width: 640, height: 360, zoom: 6, rotation: 0, minimumZoom: 6 }, night, environment)
  return { ground, objects: scene.children.list.filter(child => !before.has(child)) }
}

function renderBrakeLights(lights: Phaser.GameObjects.Graphics, lamps: readonly { x: number; y: number }[]) {
  lights.fillStyle(0xff3038, 1)
  for (const lamp of lamps) lights.fillCircle(lamp.x, lamp.y, 2.1 * VEHICLE_VISUAL_SCALE)
}

function createVehicleRenderer(scene: Phaser.Scene, content: StudioContent, artwork: { image: HTMLImageElement; bounds: ReturnType<typeof vehicleBitmapBounds>; skin: VehicleSkinId | undefined }, sun?: RaceSun) {
  return new VehicleSpriteRenderer(scene, getVehicleBitmap, undefined, {
    skin: { id: artwork.skin ?? VINTAGE_SKIN_ID, car: content.car, bitmap: artwork.image, bounds: artwork.bounds }, sun,
  })
}

/** A scene-owned rendering-only preview: no race session, physics, or progression. */
export async function createStudioTrackPreview(parent: HTMLElement, content: StudioContent,
  artwork: { image: HTMLImageElement; bounds: ReturnType<typeof vehicleBitmapBounds>; skin: VehicleSkinId | undefined },
  getState: () => { night: boolean; rotation: number; braking: boolean; lights?: StudioLightAnchors | undefined }): Promise<() => void> {
  const { skin } = artwork
  const track = createStarterTrack(asTrackId('studio-preview'), 0)
  const geometry = buildTrackGeometry(track)
  const environment = getTrackEnvironment(track.environmentId)
  const point = geometry.path.points[Math.floor(geometry.path.points.length / 8)]
  if (!point) throw new Error('Starter track has no points')
  let renderer: VehicleSpriteRenderer | undefined
  let dayRenderer: VehicleSpriteRenderer | undefined
  let sun: RaceSun | undefined
  let beams: NightBeamRenderer | undefined
  let ground: GroundTextureRenderer | undefined
  let groundObjects: Phaser.GameObjects.GameObject[] = []
  let road: Phaser.GameObjects.Graphics
  let lights: Phaser.GameObjects.Graphics
  let lastNight: boolean | undefined
  let readyResolve: () => void = () => {}
  let readyReject: (error: unknown) => void = () => {}
  const ready = new Promise<void>((resolve, reject) => { readyResolve = resolve; readyReject = reject })
  let rendered = false
  const game = new Phaser.Game({
    type: Phaser.AUTO, parent, width: 640, height: 360, backgroundColor: '#547440',
    scene: {
      preload() {
        const scene = this as Phaser.Scene
        const config = raceSunConfig(window.location.search, false, false)
        if (config && scene.game.renderer.type === Phaser.WEBGL ) {
          sun = new RaceSun(scene, normalizeTrackEnvironmentId(track.environmentId), config)
          sun.preload()
        }
      },
      create() {
        try {
        const scene = this as Phaser.Scene
        road = scene.add.graphics()
        lights = scene.add.graphics().setDepth(1000)
        renderer = createVehicleRenderer(scene, content, artwork)
        if (sun) sun.start(geometry.path.points)
        if (sun && content.artwork.type === 'bundled') {
          dayRenderer = createVehicleRenderer(scene, content, artwork, sun)
        }
        beams = new NightBeamRenderer(scene, Phaser.BlendModes.ADD)
        scene.cameras.main.setZoom(6).centerOn(point.x, point.y)
        } catch (error) { readyReject(error) }
      },
      update() {
        try {
        const scene = this as Phaser.Scene
        const state = getState()
        if (state.night !== lastNight) {
          scene.cameras.main.setBackgroundColor((state.night ? environment.night : environment.day).raceGround)
          ground?.destroy(); for (const object of groundObjects) object.destroy()
          const renderedGround = renderGround(scene, point, state.night, normalizeTrackEnvironmentId(track.environmentId), sun)
          ground = renderedGround.ground; groundObjects = renderedGround.objects
          road.clear()
          renderTrackGeometry(road, geometry, state.night)
          lastNight = state.night
        }
        const pose = { x: point.x, y: point.y, angle: state.rotation * Math.PI / 180 }
        const transform = transformVehicleLights(content.car, pose, state.braking, undefined, { skin, override: state.lights })
        renderer?.beginFrame(); dayRenderer?.beginFrame()
        const active = !state.night && dayRenderer ? dayRenderer : renderer
        active?.drawPlayer(content.car, pose.x, pose.y, { angle: pose.angle, scaleX: VEHICLE_VISUAL_SCALE, scaleY: VEHICLE_VISUAL_SCALE, depth: 100, moving: false })
        renderer?.endFrame(); dayRenderer?.endFrame()
        beams?.render(state.night ? [transform] : [])
        lights.clear()
        if (state.night) renderNightLights(lights, [transform], [])
        if (state.braking) renderBrakeLights(lights, transform.taillights)
        if (!rendered) { rendered = true; readyResolve() }
        } catch (error) { readyReject(error); throw error }
      },
    },
  })
  try { await ready } catch (error) { game.destroy(true); throw error }
  return () => { ground?.destroy(); renderer?.destroy(); dayRenderer?.destroy(); beams?.destroy(); sun?.destroy(); game.destroy(true) }
}
