import type Phaser from 'phaser'

type Artwork = HTMLImageElement | HTMLCanvasElement
// Roughly two source texels per screen pixel at racing zoom, with headroom
// for countdown. The renderer sets world bounds from the original descriptor.
const RACE_BODY_WIDTH = 96

export function filterVehicleArt(image: Artwork, width: number): Artwork {
  if (!width || image.width <= width) return image
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = Math.max(1, Math.round(width * image.height / image.width))
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not prepare race artwork')
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas
}

export function registerRaceBody(textures: Phaser.Textures.TextureManager, key: string, image: Artwork, pixelRatio: number | undefined): boolean {
  const width = pixelRatio ? Math.round(RACE_BODY_WIDTH * pixelRatio) : image.width
  if (textures.exists(key)) {
    // Shared bodies survive a rematch, including a change of graphics quality.
    if (!pixelRatio || textures.get(key).getSourceImage().width === Math.min(width, image.width)) return true
    textures.remove(key)
  }
  const source = filterVehicleArt(image, width)
  return Boolean(source instanceof HTMLCanvasElement ? textures.addCanvas(key, source) : textures.addImage(key, source))
}
