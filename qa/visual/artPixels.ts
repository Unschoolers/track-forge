const THUMBNAIL_SIZE = 384
const PREVIEW_QUALITY = .92

export async function decode(url: string) {
  const image = new Image()
  image.src = url
  try {
    await image.decode()
  } catch (cause) {
    throw new Error(`Cannot decode ${url}`, { cause })
  }
  return image
}

export function surface(width: number, height: number) {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { willReadFrequently: true })
  if (!context) throw new Error('A 2D canvas is required for pixel checks')
  return context
}

export function thumbnail(image: HTMLImageElement | HTMLCanvasElement) {
  const scale = Math.min(1, THUMBNAIL_SIZE / Math.max(image.width, image.height))
  const ctx = surface(Math.round(image.width * scale), Math.round(image.height * scale))
  ctx.drawImage(image, 0, 0, ctx.canvas.width, ctx.canvas.height)
  const encoded = ctx.canvas.toDataURL('image/webp', PREVIEW_QUALITY)
  ctx.canvas.width = 0
  return encoded
}
