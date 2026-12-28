import { SCENERY_VARIANTS, type HouseFacing, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { Tree } from '@/domain/model'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'
import type { TreeSeason } from '@/domain/track/treeSeason'
import { propSpriteKind, resolvedSceneryVariant, sceneryThumbnail, treeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { isUprightFrame, mirroredProp } from '@/presentation/environments/sceneryOrientation'
import { button, element } from '@/ui/dom'
import { editorIcon, editorIconButton } from './editorIcons'

interface Appearance {
  readonly kind: SceneryPropKind | 'tree'
  readonly season?: TreeSeason | undefined
  readonly rotation?: number | undefined
  readonly facing?: HouseFacing | undefined
}

interface VariantPicker extends Appearance {
  readonly selected: SceneryVariant | undefined
  readonly current?: SceneryVariant
  readonly choose: (variant?: SceneryVariant) => void
}

export function sceneryAppearance(item: Tree | SceneryProp): Appearance {
  return 'kind' in item ? item : { ...item, kind: 'tree' }
}

function thumbnail({ kind, season, rotation = 0, facing }: Appearance, variant: SceneryVariant, showRotation = false) {
  const art = element('span', 'scenery-thumbnail')
  art.setAttribute('aria-hidden', 'true')
  const frame = kind === 'tree' ? treeSpriteKind(season, variant) : propSpriteKind(kind, variant, facing)
  art.dataset.frame = frame
  if (kind !== 'tree' && isUprightFrame(kind, frame)) {
    if (mirroredProp(rotation, facing)) art.classList.add('scenery-mirrored')
  } else if (showRotation) art.style.rotate = `${rotation}deg`
  Object.assign(art.style, sceneryThumbnail(frame))
  return art
}

/** The brush and inspector share the same frame order and selection semantics. */
export function sceneryVariants(options: VariantPicker): HTMLElement {
  const { current, selected, choose } = options
  const group = element('div', 'editor-segmented-buttons scenery-variants')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Appearance')
  const random = button('Random', 'scenery-variant-random', () => choose(), 'editor-segmented-button scenery-random')
  random.setAttribute('aria-pressed', String(selected === undefined))
  random.prepend(editorIcon('shuffle'))
  group.append(random)
  for (const variant of SCENERY_VARIANTS) {
    const control = button('', `scenery-variant-${variant}`, () => choose(variant), 'editor-segmented-button scenery-variant')
    control.setAttribute('aria-pressed', String(selected === variant))
    control.setAttribute('aria-label', `Variation ${variant}`)
    control.append(thumbnail(options, variant))
    if (selected === undefined && current === variant) {
      control.setAttribute('aria-current', 'true')
      control.setAttribute('aria-label', `Pin current variation ${variant}`)
      control.title = 'Pin this look'
      control.append(editorIcon('pin'))
    }
    group.append(control)
  }
  return group
}

export function houseFacing(facing: HouseFacing | undefined, choose: (direction?: HouseFacing) => void): HTMLElement {
  const group = element('div', 'editor-segmented-buttons house-facing')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Front door direction')
  const camera = editorIconButton('camera', 'scenery-face-camera', 'Always face the camera', () => choose(), 'editor-segmented-button')
  camera.setAttribute('aria-pressed', String(!facing))
  group.append(element('span', 'label', 'Door'), camera)
  for (const direction of ['west', 'north', 'south', 'east'] as const) {
    const control = editorIconButton('arrow', `scenery-face-${direction}`, `Face ${direction}`, () => choose(direction), 'editor-segmented-button')
    control.dataset.facing = direction
    control.setAttribute('aria-pressed', String(direction === facing))
    group.append(control)
  }
  return group
}

export function sceneryCopyDock(copy: Tree | SceneryProp, done: () => void): HTMLElement {
  const dock = element('footer', 'editor-context-dock scenery-copy')
  dock.dataset.editorContextDock = ''
  dock.dataset.layout = 'one-row'
  dock.append(
    thumbnail(sceneryAppearance(copy), resolvedSceneryVariant(copy), true),
    element('span', 'label', 'Tap empty ground to copy'),
    button('Done', 'scenery-copy-done', done, 'point-choice accent'),
  )
  return dock
}
