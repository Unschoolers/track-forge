import { claimableDriverLevels, driverLevel, MAX_DRIVER_LEVEL, type DriverLevel, type DriverProgressSnapshot } from '@/domain/progression/driverXp'
import { element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

export function formatCareerXp(totalXp: number, { level, xp, required }: DriverLevel): string {
  if (level === MAX_DRIVER_LEVEL) return totalXp.toLocaleString() + ' XP · Max level'
  const nextLifetimeXp = totalXp - xp + required
  return totalXp.toLocaleString() + ' / ' + nextLifetimeXp.toLocaleString() + ' XP'
}

export function createCareerProgressBar(xp: number, required: number, label = 'Experience within current driver level'): HTMLElement {
  const bar = element('div', 'career-progress')
  bar.setAttribute('role', 'progressbar')
  bar.setAttribute('aria-label', label)
  bar.setAttribute('aria-valuemin', '0')
  bar.setAttribute('aria-valuemax', String(required))
  bar.setAttribute('aria-valuenow', String(xp))
  const fill = element('span', 'career-progress-fill')
  fill.style.width = (required > 0 ? 100 * xp / required : 0) + '%'
  bar.append(fill)
  return bar
}

export function createCareerShortcut(progress: DriverProgressSnapshot, open: () => void): HTMLButtonElement {
  const current = driverLevel(progress.totalXp)
  const { level, xp, required } = current
  const pending = claimableDriverLevels(progress).length
  const control = createMenuAction('', 'open-career', open)
  control.classList.add('career-shortcut')
  const mark = element('span', 'career-level-mark')
  mark.append(element('small', undefined, 'LEVEL'), element('strong', undefined, String(level)))
  const main = element('span', 'career-shortcut-main')
  const title = element('span', 'career-shortcut-heading')
  title.append(element('strong', undefined, 'Career'))
  if (pending) title.append(element('span', 'career-ready-badge', pending + (pending === 1 ? ' reward' : ' rewards')))
  main.append(title, createCareerProgressBar(xp, required),
    element('small', 'career-xp-copy', formatCareerXp(progress.totalXp, current)))
  const arrow = element('span', 'career-chevron', '›')
  arrow.setAttribute('aria-hidden', 'true')
  control.append(mark, main, arrow)
  control.setAttribute('aria-label', 'Career, level ' + level + ', ' + pending + ' unclaimed rewards')
  return control
}
