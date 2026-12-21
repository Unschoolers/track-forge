import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_PASS, forgeLevel, forgeSpinCount, type ForgeProgress } from '@/domain/progression/forgePass'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import sleigh from '../../../art/winter-legends-2026/car/santas-sleigh.webp'

export function createPassShortcut(progress: ForgeProgress | undefined, open: () => void, advanced = true) {
  const control = createMenuAction('', 'open-forge-pass', open)
  control.classList.add('pass-shortcut')
  const icon = element('img')
  icon.src = sleigh
  icon.alt = ''
  const pending = progress ? forgeSpinCount(progress, advanced) : 0
  const count = `${forgeLevel(progress)}/${FORGE_PASS.levels}`
  control.append(icon, element('strong', '', PASS_NAME), element('span', '', count))
  if (pending) control.append(element('span', 'career-ready-badge', `${pending} ${pending === 1 ? 'spin' : 'spins'}`))
  control.setAttribute('aria-label', `${PASS_NAME}, ${FORGE_PASS.title}, ${count} levels, ${pending} spins available`)
  return control
}
