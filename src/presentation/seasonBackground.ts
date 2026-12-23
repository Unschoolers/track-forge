import type { SeasonBackgroundArt } from '@/domain/progression/seasonBackground'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { titleArtworkByCar } from '@/presentation/titleArtwork'
import winter from '@/assets/seasonal/winter-legends-2026/promo.webp'

/** Resolve the exact published revision or the corresponding bundled season artwork. */
export function seasonBackgroundUrl(art: SeasonBackgroundArt): string {
  if (typeof art === 'object') return cardBackgroundUrl(art)
  if (art === 'hearth' || art === 'circuit') return cardBackgroundUrl(art)
  return art === 'winter' ? winter : titleArtworkByCar[art]
}
