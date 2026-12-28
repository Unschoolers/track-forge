import { SCENERY_VARIANTS, type SceneryVariant } from '@/domain/track/sceneryTransform'
import type { SceneryPropKind } from '@/domain/track/trackEnvironment'
import type { TreeSeason } from '@/domain/track/treeSeason'
import { propSpriteKind, sceneryThumbnail, treeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { isMirroredAngle, isUprightFrame } from '@/presentation/environments/sceneryOrientation'
import { button, element } from '@/ui/dom'
import { editorIcon } from './editorIcons'

interface VariantPicker {
  readonly kind: SceneryPropKind | 'tree'
  readonly season?: TreeSeason | undefined
  readonly rotation?: number
  readonly selected: SceneryVariant | undefined
  readonly choose: (variant?: SceneryVariant) => void
}

/** The brush and inspector share the same frame order and selection semantics. */
export function sceneryVariants({ kind, season, rotation = 0, selected, choose }: VariantPicker): HTMLElement {
  const group = element('div', 'editor-segmented-buttons scenery-variants')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', 'Appearance')
  const random = button('Random', 'scenery-variant-random', () => choose(), 'editor-segmented-button scenery-random')
  random.setAttribute('aria-pressed', String(selected === undefined))
  random.prepend(editorIcon('shuffle'))
  group.append(random)
  for (const variant of SCENERY_VARIANTS) {
    const frame = kind === 'tree' ? treeSpriteKind(season, variant) : propSpriteKind(kind, variant)
    const control = button('', `scenery-variant-${variant}`, () => choose(variant), 'editor-segmented-button scenery-variant')
    control.setAttribute('aria-pressed', String(selected === variant))
    control.setAttribute('aria-label', `Variation ${variant}`)
    const art = element('span', 'scenery-thumbnail')
    art.setAttribute('aria-hidden', 'true')
    art.dataset.frame = frame
    if (kind !== 'tree' && isMirroredAngle(rotation) && isUprightFrame(kind, propSpriteKind(kind, variant))) {
      art.classList.add('scenery-mirrored')
    }
    Object.assign(art.style, sceneryThumbnail(frame))
    control.append(art)
    group.append(control)
  }
  return group
}
