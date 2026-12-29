import { SCENERY_VARIANTS, type DirectionalPropKind, type SceneryFacing, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { Tree } from '@/domain/model'
import type { SceneryProp, SceneryPropKind } from '@/domain/track/trackEnvironment'
import type { TreeSeason } from '@/domain/track/treeSeason'
import { propSpriteKind, resolvedSceneryVariant, sceneryThumbnail, treeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { isUprightFrame, mirroredProp, sceneryFacingRotation } from '@/presentation/environments/sceneryOrientation'
import { isOverheadCityProp } from '@/presentation/environments/sceneryView'
import { button, element } from '@/ui/dom'
import { editorIcon, editorIconButton } from './editorIcons'

interface Appearance {
  readonly kind: SceneryPropKind | 'tree'
  readonly season?: TreeSeason | undefined
  readonly rotation?: number | undefined
  readonly facing?: SceneryFacing | undefined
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
  const frame = kind === 'tree' ? treeSpriteKind(season, variant) : propSpriteKind(kind, variant, facing, rotation)
  art.dataset.frame = frame
  if (kind !== 'tree' && isOverheadCityProp(kind)) {
    const angle = sceneryFacingRotation(rotation, facing)
    if (angle) art.style.rotate = `${angle}deg`
  } else if (kind !== 'tree' && isUprightFrame(kind, frame)) {
    if (mirroredProp(kind, rotation, facing)) art.classList.add('scenery-mirrored')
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

function directionLabels(kind: DirectionalPropKind) {
  if (kind === 'city-bus-stop') return { label: 'Open', title: 'Shelter opening direction' }
  if (kind === 'city-trash-bin') return { label: 'Front', title: 'Front direction' }
  if (isOverheadCityProp(kind)) return { label: 'Roof', title: 'Roof orientation' }
  return { label: 'Face', title: 'Facing direction' }
}

export function sceneryFacing(kind: DirectionalPropKind, facing: SceneryFacing | undefined, choose: (direction?: SceneryFacing) => void): HTMLElement {
  const group = element('div', 'editor-segmented-buttons scenery-facing')
  group.setAttribute('role', 'group')
  const { label, title } = directionLabels(kind)
  group.setAttribute('aria-label', title)
  const roof = isOverheadCityProp(kind)
  const defaultFacing = editorIconButton(
    roof ? 'reset' : 'camera', roof ? 'scenery-face-default' : 'scenery-face-camera',
    roof ? 'Default orientation' : 'Always face the camera', () => choose(), 'editor-segmented-button',
  )
  defaultFacing.setAttribute('aria-pressed', String(!facing))
  group.append(element('span', 'label', label), defaultFacing)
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
