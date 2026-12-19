import { FORGE_PASS, forgeSpinCount, type ForgeProgress } from '@/domain/progression/forgePass'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import sleigh from '../../../art/winter-legends-2026/car/santas-sleigh.webp'

export function createPassShortcut(progress: ForgeProgress | undefined, open: () => void) {
  const control = createMenuAction('', 'open-forge-pass', open)
  control.classList.add('pass-shortcut')
  const icon = element('img')
  icon.src = sleigh
  icon.alt = ''
  const pending = progress ? forgeSpinCount(progress) : 0
  const count = `${progress?.days.length ?? 0}/${FORGE_PASS.levels}`
  control.append(icon, element('strong', '', 'Forge Pass'), element('span', '', count))
  if (pending) control.append(element('span', 'career-ready-badge', `${pending} ${pending === 1 ? 'spin' : 'spins'}`))
  control.setAttribute('aria-label', `Forge Pass, ${FORGE_PASS.title}, ${count} days, ${pending} spins available`)
  return control
}
