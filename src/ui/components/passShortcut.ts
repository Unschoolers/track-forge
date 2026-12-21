import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'
import { pendingSeasonSpins, type PlayerSeasonPass } from '@/application/progression/playerSeasonPasses'
import { PASS_NAME } from '@/domain/gameBrand'
import { forgeLevel, forgeSpinCount, type ForgeProgress } from '@/domain/progression/forgePass'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import sleigh from '@/assets/seasonal/winter-legends-2026/car/santas-sleigh.webp'

export function createPassShortcut(progress: ForgeProgress | undefined, open: () => void, advanced = true,
  season: SeasonDefinition = winterSeason, passes: readonly PlayerSeasonPass[] = []) {
  const control = createMenuAction('', 'open-forge-pass', open)
  control.classList.add('pass-shortcut')
  const icon = element('img')
  icon.src = season.id === winterSeason.id ? sleigh : vehicleBitmapUrl(season.theme === 'winter' ? 'blue' : season.theme)
  icon.alt = ''
  const pending = passes.length ? passes.reduce((count, pass) => count + pendingSeasonSpins(pass), 0)
    : progress ? forgeSpinCount(progress, advanced && season.advanced, season) : 0
  const count = `${forgeLevel(progress)}/${season.levels}`
  control.append(icon, element('strong', '', PASS_NAME), element('span', '', count))
  if (pending) control.append(element('span', 'career-ready-badge', `${pending} ${pending === 1 ? 'spin' : 'spins'}`))
  control.setAttribute('aria-label', `${PASS_NAME}, ${season.title}, ${count} levels, ${pending} spins available`)
  return control
}
