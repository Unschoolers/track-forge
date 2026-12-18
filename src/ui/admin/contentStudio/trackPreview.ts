import Phaser from 'phaser'
import type { StudioContent } from '@/domain/contentStudio/catalog'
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
import { renderTrackGeometry } from '@/phaser/rendering/trackRenderer'

/** A scene-owned rendering-only preview: no race session, physics, or progression. */
export async function createStudioTrackPreview(parent: HTMLElement, content: StudioContent,
  artwork: { image: HTMLImageElement; bounds: ReturnType<typeof vehicleBitmapBounds>; skin: VehicleSkinId | undefined },
  getState: () => { night: boolean; rotation: number; braking: boolean }): Promise<() => void> {
  const { image, bounds, skin } = artwork
  const track = createStarterTrack(asTrackId('studio-preview'), 0)
  const geometry = buildTrackGeometry(track)
  const environment = getTrackEnvironment(track.environmentId)
  const point = geometry.path.points[Math.floor(geometry.path.points.length / 8)]
  if (!point) throw new Error('Starter track has no points')
  let renderer: VehicleSpriteRenderer | undefined
  let beams: NightBeamRenderer | undefined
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
      create() {
        try {
        const scene = this as Phaser.Scene
        road = scene.add.graphics()
        lights = scene.add.graphics().setDepth(1000)
        renderer = new VehicleSpriteRenderer(scene, getVehicleBitmap, undefined, {
          skin: { id: skin ?? VINTAGE_SKIN_ID, car: content.car, bitmap: image, bounds },
        })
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
          road.clear()
          renderTrackGeometry(road, geometry, state.night)
          lastNight = state.night
        }
        const pose = { x: point.x, y: point.y, angle: state.rotation * Math.PI / 180 }
        const transform = transformVehicleLights(content.car, pose, state.braking, undefined, { skin, override: content.lights })
        renderer?.beginFrame()
        renderer?.drawPlayer(content.car, pose.x, pose.y, { angle: pose.angle, scaleX: VEHICLE_VISUAL_SCALE, scaleY: VEHICLE_VISUAL_SCALE, depth: 100, moving: false })
        renderer?.endFrame()
        beams?.render(state.night ? [transform] : [])
        lights.clear()
        if (state.night) renderNightLights(lights, [transform], [])
        if (state.braking) {
          lights.fillStyle(0xff3038, 1)
          for (const lamp of transform.taillights) lights.fillCircle(lamp.x, lamp.y, 2.1 * VEHICLE_VISUAL_SCALE)
        }
        if (!rendered) { rendered = true; readyResolve() }
        } catch (error) { readyReject(error); throw error }
      },
    },
  })
  try { await ready } catch (error) { game.destroy(true); throw error }
  return () => { renderer?.destroy(); beams?.destroy(); game.destroy(true) }
}
