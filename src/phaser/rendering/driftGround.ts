import type Phaser from 'phaser'
import type { DriftCourse } from '@/domain/race/driftCourse'
import { HALF, LOT } from '@/domain/race/driftLayouts'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { context, lot } from '@/presentation/driftLot'
import { environmentPaintMaterial } from '@/presentation/environments/grassPaintMaterials'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { EditorGroundOverview } from './editorGroundOverview'
import { WORLD_RENDER_DEPTH } from './renderLayers'

const PARKING = { material: 2, pixels: 768, worldSize: 384 } as const
const COURSE_KEY = 'drift-course'

/** Bake the static markings once per launch. Only the parking tile pool follows the camera. */
export function createDriftGround(scene: Phaser.Scene, path: RoadPath, course: DriftCourse) {
  const parking = createDriftParking(scene)
  const paint = document.createElement('canvas')
  paint.width = LOT.width
  paint.height = LOT.height
  lot(path, course)(context(paint), { x: LOT.width * HALF, y: LOT.height * HALF }, LOT.width * HALF)
  if (!scene.textures.addCanvas(COURSE_KEY, paint)) throw new Error('Unable to register Drift markings')
  const lines = scene.add.image(0, 0, COURSE_KEY).setOrigin(0).setDepth(WORLD_RENDER_DEPTH.road)
  return {
    render(view: GroundViewport) { parking.render(view) },
    destroy() {
      parking.destroy()
      lines.destroy()
      scene.textures.remove(COURSE_KEY)
    },
  }
}

export function createDriftParking(scene: Phaser.Scene) {
  const parking = new EditorGroundOverview(scene)
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PARKING.pixels
  const surface = environmentPaintMaterial(PARKING.material, true, 'cityscape')
  context(canvas).drawImage(surface, 0, 0, canvas.width, canvas.height)
  const replacement = { canvas, worldSize: PARKING.worldSize }
  return {
    render(view: GroundViewport) { parking.render(view, 'cityscape', false, undefined, replacement) },
    destroy() { parking.destroy() },
  }
}
