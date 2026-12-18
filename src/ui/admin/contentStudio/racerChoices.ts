import type { RacerRecord } from '@/domain/contentStudio/racers'
import { element } from '@/ui/dom'

/** Keep older revisions selectable when editing or reusing a Cup. */
export function populateRacerChoices(select: HTMLSelectElement, items: readonly RacerRecord[]): RacerRecord[] {
  const racers = items.filter(item => item.state === 'published' && item.definition.cards.Common)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const names = new Map<string, number>()
  for (const { definition: { label } } of racers) names.set(label, (names.get(label) ?? 0) + 1)
  const none = element('option', '', 'Use featured vehicle racer')
  none.value = ''
  select.replaceChildren(none)
  const seen = new Set<string>()
  for (const { definition: { label, id }, revision } of racers) {
    const suffix = seen.has(id) ? 'Previous' : 'Latest'
    const title = names.get(label) === 1 ? label : `${label} · ${suffix} · ${revision.slice(0, 8)}`
    const option = element('option', '', title)
    option.value = `${id}:${revision}`
    select.append(option)
    seen.add(id)
  }
  return racers
}
