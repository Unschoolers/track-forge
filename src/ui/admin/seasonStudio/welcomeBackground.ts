import { seasonBackgroundDefinition, seasonBackgroundFeature } from '@/domain/progression/seasonBackground'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
import { createUiSurface, element } from '@/ui/dom'
import type { SeasonLibrary } from './library'

export function createWelcomeBackground(library: SeasonLibrary): HTMLElement {
  const canonical = seasonBackgroundDefinition(library.current.definition)
  const pinned = library.backgroundReward
  const { definition } = seasonBackgroundFeature(pinned?.id === canonical.id ? pinned : canonical)
  const row = createUiSurface('div', 'season-welcome-background', 'dense')
  const image = element('img')
  image.alt = `${definition.title} welcome background`
  image.src = seasonBackgroundUrl(definition.artwork)
  image.loading = 'lazy'
  const copy = element('div')
  copy.append(element('strong', '', pinned ? 'Free welcome background · Fixed' : 'Free welcome background'),
    element('p', 'season-hint', 'Awarded once to all players on their first online sync during this season. Independent of the startup image.'))
  row.append(image, copy)
  return row
}
