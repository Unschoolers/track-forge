import { legendaryIdentity, racerVersion } from './racerIdentity'
import type { RacerRecord } from '@/domain/contentStudio/racers'
import { element } from '@/ui/dom'

/** Keep older revisions selectable when editing or reusing a Cup. */
export function populateRacerChoices(select: HTMLSelectElement, items: readonly RacerRecord[]): RacerRecord[] {
  const racers = items.filter(item => item.state === 'published' && item.definition.cards.Common)
    .sort((a, b) => b.updatedAt - a.updatedAt)
  const none = element('option', '', 'Use featured vehicle racer')
  none.value = ''
  select.replaceChildren(none)
  const seen = new Set<string>()
  for (const record of racers) {
    const { definition: { label, id }, revision } = record
    const suffix = seen.has(id) ? 'Previous' : 'Latest'
    const title = [label, legendaryIdentity(record), suffix, racerVersion(record)].filter(Boolean).join(' · ')
    const option = element('option', '', title)
    option.value = `${id}:${revision}`
    select.append(option)
    seen.add(id)
  }
  return racers
}
