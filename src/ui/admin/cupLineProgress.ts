import { createUiSurface, element } from '@/ui/dom'
import './cupLineProgress.css'

export interface LineProgress {
  readonly index: number
  readonly completed: number
  readonly total: number
  readonly detail: string
}

const FULL = 100

export function createLineMeter(name: string) {
  const row = element('div', 'admin-line-meter')
  const label = element('strong', '', name)
  const percent = element('strong', 'admin-line-percent', '0%')
  const bar = element('progress')
  bar.setAttribute('aria-label', name)
  bar.max = FULL
  bar.value = 0
  const status = element('small', 'admin-muted', 'Waiting')
  row.append(label, percent, bar, status)
  function set(fraction: number, detail: string) {
    const value = Math.floor(fraction * FULL + 1e-9)
    bar.value = value
    percent.textContent = `${value}%`
    status.textContent = detail
  }
  return { row, set }
}

/** Equal work budgets per round. The final unit belongs to replay verification. */
export function createCupLineProgress(label: string, names: readonly string[], completedLabel = 'rounds checked') {
  const root = createUiSurface('section', 'admin-cup-section admin-line-progress', 'dense')
  const overall = createLineMeter(label)
  const rounds = names.map((name, index) => createLineMeter(`${index + 1} · ${name}`))
  const fractions = rounds.map(() => 0)
  root.append(overall.row, ...rounds.map(round => round.row))
  function update({ index, completed, total, detail }: LineProgress) {
    const round = rounds[index]
    if (!round || total < 1 || completed < 0 || completed > total) throw new Error('Invalid round progress.')
    const fraction = completed / total
    fractions[index] = fraction
    round.set(fraction, detail)
    const finished = fractions.filter(value => value === 1).length
    const progress = fractions.reduce((sum, value) => sum + value, 0) / rounds.length
    overall.set(progress, `${finished} of ${rounds.length} ${completedLabel}`)
  }
  return { root, update, rounds }
}
