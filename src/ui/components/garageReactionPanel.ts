import { PASS_NAME } from '@/domain/gameBrand'
import { CAREER_REACTIONS, isCareerReaction, ownsReaction, reactionLabel, replaceReactionSlot } from '@/domain/progression/reactionLoadout'
import { RACE_REACTIONS, isRaceReaction, type RaceReaction } from '@/domain/progression/trackChallenge'
import { createRaceReaction } from './raceReaction'
import type { ReactionGarageActions } from './reactionGarageActions'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

function reactionRequirement(id: RaceReaction): string {
  return isCareerReaction(id) ? `Level ${CAREER_REACTIONS[id].level}` : PASS_NAME
}

export function createGarageReactionPanel(actions: ReactionGarageActions) {
  const root = createUiSurface('section', 'garage-reactions-panel', 'dense')
  root.setAttribute('aria-label', 'Race reaction collection')
  const slots = createUiSurface('div', 'garage-reaction-slots')
  slots.setAttribute('role', 'group')
  slots.setAttribute('aria-label', 'Equipped reaction slots')
  const collection = createUiSurface('div', 'garage-reaction-collection')
  collection.setAttribute('role', 'group')
  collection.setAttribute('aria-label', 'All race reactions')
  const status = element('p', 'garage-reaction-hint')
  status.setAttribute('role', 'status')
  let selected = 0
  let error = ''
  function refresh() {
    const view = actions.read()
    slots.replaceChildren()
    collection.replaceChildren()
    for (const [index, id] of view.equipped.entries()) {
      const control = createMenuAction('', `reaction-slot-${index}`, () => { selected = index; error = ''; refresh(); preview(`reaction-slot-${index}`) })
      control.classList.add('garage-reaction-slot')
      control.append(createRaceReaction(id, true), element('small', undefined, String(index + 1)))
      control.setAttribute('aria-label', `Slot ${index + 1}: ${reactionLabel(id)}`)
      control.setAttribute('aria-pressed', String(selected === index))
      slots.append(control)
    }
    for (const id of Object.keys(RACE_REACTIONS)) {
      if (!isRaceReaction(id)) continue
      const owned = ownsReaction(id, view)
      const equipped = view.equipped.includes(id)
      const detail = owned ? (equipped ? 'Equipped' : 'Unlocked') : reactionRequirement(id)
      const control = createMenuAction('', `equip-reaction-${id}`, () => {
        const latest = actions.read()
        const next = replaceReactionSlot(latest.equipped, selected, id, latest)
        if (!latest.canEdit || !next || !actions.save(next)) error = 'Reaction selection could not be saved.'
        else error = ''
        refresh()
        preview(`equip-reaction-${id}`)
      })
      control.classList.add('garage-reaction-choice')
      control.dataset.locked = String(!owned)
      control.disabled = !owned || !view.canEdit
      control.setAttribute('aria-label', `${reactionLabel(id)} · ${detail}`)
      control.append(createRaceReaction(id, true), element('strong', undefined, reactionLabel(id)), element('small', undefined, detail))
      collection.append(control)
    }
    status.textContent = error || (!view.canEdit ? 'Connect your Career account to customize reactions.' : `Replacing slot ${selected + 1} · choose an unlocked reaction. Changes save automatically.`)
  }
  function preview(id: string) {
    const control = root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`)
    control?.focus({ preventScroll: true })
    control?.querySelector('.race-reaction')?.classList.add('garage-reaction-preview')
  }
  root.append(element('h3', undefined, 'Equipped reactions'), slots, status,
    element('h3', undefined, 'Collection'), collection)
  refresh()
  return { root, refresh }
}
