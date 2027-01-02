import { claimableDriverLevels, driverLevel, MAX_DRIVER_LEVEL, type DriverLevel, type DriverProgressSnapshot } from '@/domain/progression/driverXp'
import { createHomeNavigationIcon } from '@/ui/components/homeNavigationIcon'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export function formatCareerXp(totalXp: number, { level, xp, required }: DriverLevel): string {
  if (level === MAX_DRIVER_LEVEL) return `${totalXp.toLocaleString()} XP · Max level`
  const nextLifetimeXp = totalXp - xp + required
  return `${totalXp.toLocaleString()} / ${nextLifetimeXp.toLocaleString()} XP`
}

export function createCareerProgressBar(xp: number, required: number, label = 'Experience within current driver level'): HTMLElement {
  const bar = element('div', 'career-progress')
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', label)
  bar.setAttribute('aria-valuemin', '0')
  bar.setAttribute('aria-valuemax', String(required))
  bar.setAttribute('aria-valuenow', String(xp))
  const fill = element('span', 'career-progress-fill')
  fill.style.width = `${required > 0 ? 100 * xp / required : 0}%`
  bar.append(fill)
  return bar
}

export function createCareerShortcut(progress: DriverProgressSnapshot, open: () => void): HTMLButtonElement {
  const current = driverLevel(progress.totalXp)
  const { level, xp, required } = current
  const pending = claimableDriverLevels(progress).length
  const control = createMenuAction('', 'open-career', open)
  control.classList.add('home-identity-career')
  const rewards = pending ? `, ${pending} unclaimed reward${pending === 1 ? '' : 's'}` : ''
  control.setAttribute('aria-label', `Career, level ${level}${rewards}`)
  control.title = formatCareerXp(progress.totalXp, current)
  control.append(element('strong', 'home-identity-level', `LV ${level}`), createCareerProgressBar(xp, required),
    element('small', 'career-xp-copy', control.title))
  if (pending) {
    const badge = createHomeNavigationIcon('quests')
    badge.classList.add('home-identity-claim')
    control.append(badge)
  }
  const chevron = element('span', 'home-career-chevron', '›')
  chevron.setAttribute('aria-hidden', 'true')
  control.append(chevron)
  return control
}
