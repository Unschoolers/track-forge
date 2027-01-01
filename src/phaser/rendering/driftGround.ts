import type Phaser from 'phaser'
import { context } from '@/presentation/driftLot'
import { environmentPaintMaterial } from '@/presentation/environments/grassPaintMaterials'
import { GROUND_TILE_SIZE, type GroundViewport } from '@/presentation/environments/groundTexture'
import { paintWetGround } from '@/presentation/environments/wetGroundArt'
import { NIGHT_LIGHTING } from '@/presentation/nightLighting'
import { EditorGroundOverview, type GroundRepeatSource } from './editorGroundOverview'

const PARKING = { material: 2, pixels: 768, worldSize: 384 } as const
let parkingTile: GroundRepeatSource | undefined

export function createDriftParking(scene: Phaser.Scene, wet = false) {
  const parking = new EditorGroundOverview(scene)
  let lighting: boolean | undefined
  let replacement: GroundRepeatSource | undefined
  return {
    render(view: GroundViewport, night = false) {
      if (lighting !== night) {
        lighting = night
        replacement = driftParkingTile(night, wet)
      }
      parking.render(view, 'cityscape', night, undefined, replacement)
    },
    destroy() { parking.destroy() },
  }
}

export function driftParkingTile(night = false, wet = false): GroundRepeatSource {
  if (!night && !wet && parkingTile) return parkingTile
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = PARKING.pixels
  const surface = environmentPaintMaterial(PARKING.material, !night, 'cityscape')
  const ctx = context(canvas)
  ctx.drawImage(surface, 0, 0, canvas.width, canvas.height)
  if (night) {
    ctx.fillStyle = NIGHT_LIGHTING.cityscape.roadTint
    ctx.fillRect(0, 0, canvas.width, canvas.height)
  }
  if (wet) {
    ctx.scale(canvas.width / GROUND_TILE_SIZE, canvas.height / GROUND_TILE_SIZE)
    paintWetGround(ctx, { environment: 'cityscape', variant: 0, night, left: 0, top: 0 })
  }
  const tile = { canvas, worldSize: PARKING.worldSize }
  // Only the existing clear daylight artwork stays globally cached.
  if (!night && !wet) parkingTile = tile
  return tile
}
