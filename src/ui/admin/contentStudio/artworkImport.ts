import type { StudioArtwork } from '@/domain/contentStudio/catalog'

const MAX_DIMENSION = 2048
const MAX_BYTES = 768 * 1024
const MAX_SOURCE_BYTES = 20 * 1024 * 1024
const MAX_SOURCE_PIXELS = 16_777_216

export function artworkDimensions(width: number, height: number): { width: number; height: number } {
  if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width < 1 || height < 1 || width * height > MAX_SOURCE_PIXELS) throw new Error('Invalid or excessively large image dimensions.')
  const scale = Math.min(1, MAX_DIMENSION / width, MAX_DIMENSION / height)
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) }
}

function dataUrl(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader()
    reader.onerror = () => reject(new Error('Could not read image.'))
    reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Could not read image.'))
    reader.readAsDataURL(blob)
  })
}

function decode(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const url = URL.createObjectURL(file)
    const image = new Image()
    image.onload = () => { URL.revokeObjectURL(url); resolve(image) }
    image.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not decode image.')) }
    image.src = url
  })
}

function encode(canvas: HTMLCanvasElement, quality: number): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob?.type !== 'image/webp') reject(new Error('WebP encoding is unavailable.'))
    else resolve(blob)
  }, 'image/webp', quality))
}

async function validateSignature(file: File): Promise<void> {
  const bytes = new Uint8Array(await file.slice(0, 12).arrayBuffer())
  const png = [137, 80, 78, 71, 13, 10, 26, 10].every((byte, index) => bytes[index] === byte)
  const webp = [82, 73, 70, 70].every((byte, index) => bytes[index] === byte) &&
    [87, 69, 66, 80].every((byte, index) => bytes[index + 8] === byte)
  if (file.type === 'image/png' ? !png : !webp) throw new Error('Image type does not match its contents.')
}

/** Import artwork only; this does not modify existing bundled assets. */
export async function importStudioArtwork(file: File, options: { normalize?: boolean; vehicle?: boolean } = {}): Promise<StudioArtwork> {
  const artwork = await normalizeArtwork(file, options)
  if (!options.vehicle) return artwork
  const { keyVehicle } = await import('./studioPaint')
  return keyVehicle(artwork)
}

async function normalizeArtwork(file: File, options: { normalize?: boolean }): Promise<StudioArtwork> {
  if (!['image/png', 'image/webp'].includes(file.type) || file.size === 0 || file.size > MAX_SOURCE_BYTES) throw new Error('Choose a PNG or WebP image under 20 MiB.')
  await validateSignature(file)
  const image = await decode(file)
  const { width, height } = artworkDimensions(image.naturalWidth, image.naturalHeight)
  const needsNormalization = width !== image.naturalWidth || height !== image.naturalHeight || file.size > MAX_BYTES
  if (!needsNormalization) return { type: 'upload', dataUrl: await dataUrl(file), width, height }
  if (!options.normalize) throw new Error('Image exceeds 2048 pixels or 768 KiB. Enable normalization to import it.')
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image normalization is unavailable.')
  context.drawImage(image, 0, 0, width, height)
  for (const quality of [0.9, 0.75, 0.6, 0.45, 0.3]) {
    const blob = await encode(canvas, quality)
    if (blob.size <= MAX_BYTES) return { type: 'upload', dataUrl: await dataUrl(blob), width, height }
  }
  throw new Error('Image cannot be compressed to 768 KiB without further editing.')
}
