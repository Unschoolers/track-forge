import type Phaser from 'phaser'
import { context } from '@/presentation/driftLot'
import { environmentPaintMaterial } from '@/presentation/environments/grassPaintMaterials'
import type { GroundViewport } from '@/presentation/environments/groundTexture'
import { EditorGroundOverview, type GroundRepeatSource } from './editorGroundOverview'

const PARKING = { material: 2, pixels: 768, worldSize: 384 } as const
let parkingTile: GroundRepeatSource | undefined

export function createDriftParking(scene: Phaser.Scene) {
  const parking = new EditorGroundOverview(scene)
  const replacement = driftParkingTile()
  return {
    render(view: GroundViewport) { parking.render(view, 'cityscape', false, undefined, replacement) },
    destroy() { parking.destroy() },
  }
}

export function driftParkingTile(): GroundRepeatSource {
  if (parkingTile) return parkingTile
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PARKING.pixels
  const surface = environmentPaintMaterial(PARKING.material, true, 'cityscape')
  context(canvas).drawImage(surface, 0, 0, canvas.width, canvas.height)
  parkingTile = { canvas, worldSize: PARKING.worldSize }
  return parkingTile
}
