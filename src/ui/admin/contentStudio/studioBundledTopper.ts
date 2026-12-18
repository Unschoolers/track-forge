import { TOPPER_COLORS, type TopperColor } from '@/application/multiplayer/playerIdentity'
import { bundledTopperIcon } from '@/domain/contentStudio/bundledCosmetics'
import type { StudioArtwork } from '@/domain/contentStudio/catalog'
import { TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_COLUMNS, TOPPER_ATLAS_URL, topperAtlasFrame } from '@/presentation/topperAtlas'
import { createTopperMarker } from '@/ui/components/playerTopperPicker'
import { button, element } from '@/ui/dom'
import './studioBundledTopper.css'

export function createBundledTopperVisual(id: string, color: TopperColor = 'cyan'): HTMLElement | undefined {
  const icon = bundledTopperIcon(id)
  if (!icon) return undefined
  return createTopperMarker({ icon, color })
}

export function createTopperColorSelector(initial: TopperColor, change: (color: TopperColor) => void): HTMLElement {
  const group = element('div', 'studio-topper-colors')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Topper color')
  const choices = new Map<TopperColor, HTMLButtonElement>()
  for (const color of Object.keys(TOPPER_COLORS) as TopperColor[]) {
    const choice = button(color, `studio-topper-color-${color}`, () => {
      for (const [value, control] of choices) control.setAttribute('aria-pressed', String(value === color))
      change(color)
    }, 'tf-menu-action studio-topper-color')
    choice.setAttribute('aria-label', `${color} topper color`)
    choice.setAttribute('aria-pressed', String(color === initial))
    choice.style.setProperty('--studio-topper-color', `#${TOPPER_COLORS[color].toString(16).padStart(6, '0')}`)
    choices.set(color, choice)
    group.append(choice)
  }
  return group
}

export async function copyBundledTopperArtwork(id: string, color: TopperColor = 'cyan'): Promise<StudioArtwork> {
  const icon = bundledTopperIcon(id)
  if (!icon) throw new Error('No bundled artwork for this topper')
  const image = await new Promise<HTMLImageElement>((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('Could not load bundled topper artwork'))
    img.src = TOPPER_ATLAS_URL
  })
  const canvas = document.createElement('canvas')
  canvas.width = TOPPER_ATLAS_CELL_SIZE
  canvas.height = TOPPER_ATLAS_CELL_SIZE
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Could not create topper artwork canvas')
  const frame = topperAtlasFrame({ icon, color })
  const x = frame % TOPPER_ATLAS_COLUMNS * TOPPER_ATLAS_CELL_SIZE
  const y = Math.floor(frame / TOPPER_ATLAS_COLUMNS) * TOPPER_ATLAS_CELL_SIZE
  context.drawImage(image, x, y, TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_CELL_SIZE, 0, 0, TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_CELL_SIZE)
  const dataUrl = canvas.toDataURL('image/png')
  if (!dataUrl.startsWith('data:image/png;base64,')) throw new Error('Could not encode topper artwork')
  return { type: 'upload', dataUrl, width: TOPPER_ATLAS_CELL_SIZE, height: TOPPER_ATLAS_CELL_SIZE }
}
