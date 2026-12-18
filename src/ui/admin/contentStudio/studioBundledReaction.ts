import { bundledReactionId } from '@/domain/contentStudio/bundledCosmetics'
import type { StudioArtwork } from '@/domain/contentStudio/catalog'
import { createRaceReaction, reactionAtlas } from '@/ui/components/raceReaction'
import { importStudioArtwork } from './artworkImport'

const BASE_ROWS = 8
const MAX_DIMENSION = 2048
const BASE_FRAMES = 9

export function createBundledReactionVisual(id: string, thumbnail = false): HTMLElement | undefined {
  const reaction = bundledReactionId(id)
  if (!reaction) return undefined
  const visual = createRaceReaction(reaction, true)
  if (thumbnail) visual.style.animation = 'none'
  return visual
}

function loadImage(source: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const image = new Image()
    image.onload = () => resolve(image)
    image.onerror = () => reject(new Error('Could not decode bundled reaction artwork.'))
    image.src = source
  })
}

function canvasBlob(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(blob => {
    if (blob?.type === 'image/png') resolve(blob)
    else reject(new Error('PNG encoding is unavailable.'))
  }, 'image/png'))
}

export async function copyBundledReactionArtwork(id: string): Promise<StudioArtwork> {
  const reaction = bundledReactionId(id)
  if (!reaction) throw new Error('Unknown bundled reaction.')
  const { source, row } = reactionAtlas(reaction)
  const image = await loadImage(source)
  if (row === undefined) {
    const response = await fetch(source)
    if (!response.ok) throw new Error('Could not load bundled reaction artwork.')
    const blob = await response.blob()
    return importStudioArtwork(new File([blob], 'reaction.webp', { type: blob.type }), { normalize: true })
  }
  const sourceHeight = image.naturalHeight / BASE_ROWS
  const frameWidth = Math.min(Math.floor(image.naturalWidth / BASE_FRAMES), Math.floor(MAX_DIMENSION / BASE_FRAMES))
  const height = Math.min(sourceHeight, MAX_DIMENSION)
  const canvas = document.createElement('canvas')
  canvas.width = frameWidth * BASE_FRAMES
  canvas.height = height
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Image extraction is unavailable.')
  context.drawImage(image, 0, row * sourceHeight, image.naturalWidth, sourceHeight, 0, 0, canvas.width, canvas.height)
  const blob = await canvasBlob(canvas)
  return importStudioArtwork(new File([blob], 'reaction.png', { type: blob.type }))
}
