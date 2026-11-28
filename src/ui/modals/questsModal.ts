import type { QuestSnapshot } from '@/application/progression/questService'
import { completedQuests, QUEST_COMPLETION_BONUS, QUEST_KINDS, QUEST_RULES, type QuestPeriod } from '@/domain/progression/quests'
import { element } from '@/ui/dom'
import { createModalFrame } from '@/ui/modals/modalFrame'

export function createQuestsModal(snapshot: QuestSnapshot, close: () => void): HTMLElement {
  const { ledger, error } = snapshot
  const frame = createModalFrame('Quests', `${ledger.balance} spray paint cans`, close, 'quests-modal')
  if (error) {
    const message = element('p', 'modal-subtitle', error)
    message.setAttribute('role', 'alert')
    frame.body.append(message)
  }
  for (const period of ['daily', 'weekly'] as const satisfies readonly QuestPeriod[]) {
    const section = element('section', 'quest-period')
    const progress = ledger[period]
    const complete = completedQuests(progress, period)
    section.append(element('h3', 'quest-period-title', period === 'daily' ? 'Daily quests' : 'Weekly quests'),
      element('p', 'modal-subtitle', period === 'daily' ? 'Resets at 00:00 UTC' : 'Resets Monday at 00:00 UTC'))
    for (const kind of QUEST_KINDS) {
      const definition = QUEST_RULES[kind]
      const rule = definition[period]
      const count = progress.counts[kind]
      const row = element('div', 'quest-row')
      const title = element('div', 'quest-row-title')
      title.append(element('span', '', definition.label),
        element('span', 'quest-reward', count === rule.target ? 'Earned' : `+${rule.reward} cans`))
      const bar = element('progress', 'quest-progress')
      bar.max = rule.target
      bar.value = count
      bar.setAttribute('aria-label', `${period} ${definition.label}`)
      row.append(title, bar, element('span', 'modal-subtitle', `${count}/${rule.target}`))
      section.append(row)
    }
    section.append(element('p', 'quest-bonus',
      `Completion bonus · ${complete}/${QUEST_KINDS.length} · ${complete === QUEST_KINDS.length ? 'Earned' : `+${QUEST_COMPLETION_BONUS} cans`}`))
    frame.body.append(section)
  }
  return frame.overlay
}
