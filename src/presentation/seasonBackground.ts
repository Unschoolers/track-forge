import type { SeasonBackgroundArt } from '@/domain/progression/seasonBackground'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { titleArtworkByCar } from '@/presentation/titleArtwork'

/** Resolve the exact published revision or the corresponding bundled season artwork. */
export function seasonBackgroundUrl(art: SeasonBackgroundArt): string {
  if (typeof art === 'object') return cardBackgroundUrl(art)
  if (art === 'hearth' || art === 'circuit') return cardBackgroundUrl(art)
  // Previously cached Winter welcome awards used the theme alias; display the actual scene.
  return art === 'winter' ? cardBackgroundUrl('hearth') : titleArtworkByCar[art]
}
