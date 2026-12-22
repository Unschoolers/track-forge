import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { createSeasonPoster, seasonPromotion, type ReadPoster } from '@/ui/modals/promotion'
import { pendingSeasonSpins, type PlayerSeasonPass } from '@/application/progression/playerSeasonPasses'
import { PASS_NAME } from '@/domain/gameBrand'
import { forgeLevel, forgeSpinCount, type ForgeProgress } from '@/domain/progression/forgePass'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createRewardProgress } from './rewardRow'

interface PassShortcutOptions {
  readonly passes?: readonly PlayerSeasonPass[]
  readonly readPoster?: ReadPoster | undefined
}

export function createPassShortcut(progress: ForgeProgress | undefined, open: () => void, advanced = true,
  season: SeasonDefinition = winterSeason, { passes = [], readPoster }: PassShortcutOptions = {}) {
  const control = createMenuAction('', 'open-forge-pass', open)
  control.classList.add('pass-shortcut')
  const artwork = createSeasonPoster(seasonPromotion(season, readPoster))
  artwork.draggable = false
  artwork.setAttribute('aria-hidden', 'true')
  const pending = passes.length ? passes.reduce((count, pass) => count + pendingSeasonSpins(pass), 0)
    : progress ? forgeSpinCount(progress, advanced && season.advanced, season) : 0
  const level = forgeLevel(progress)
  const count = `${level}/${season.levels}`
  const label = element('span', 'pass-caption', PASS_NAME)
  if (pending) label.append(element('span', 'career-ready-badge', `${pending} ${pending === 1 ? 'spin' : 'spins'}`))
  control.append(artwork, label, createRewardProgress(season.title, level, season.levels))
  control.setAttribute('aria-label', `${PASS_NAME}, ${season.title}, ${count} levels, ${pending} spins available`)
  return control
}
