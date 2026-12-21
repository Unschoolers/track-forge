import { seasonSlots, winterSeason, type ForgeReward, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createUiSurface, element } from '@/ui/dom'
import { showPublishedFraming, type ReadFraming } from '@/ui/components/seasonCardScene'
import { previewDialog } from '../previewDialog'
import { rewardLevel, rewardName, rewardTile } from './rewards'

type Slot = ReturnType<typeof seasonSlots>[number]
const collectibles = seasonSlots(winterSeason).flatMap(({ reward }) => reward && reward.kind !== 'spin' ? [reward] : [])

export function assignReward(draft: SeasonDefinition, slot: Slot, reward: ForgeReward | null): SeasonDefinition {
  if (slot.day === 0) return { ...draft, welcome: reward }
  const lane = [...draft[slot.lane]]
  lane[slot.day - 1] = reward
  return { ...draft, [slot.lane]: lane }
}

function label(reward: Slot['reward']) {
  if (!reward) return 'Choose'
  return reward.kind === 'spin' ? 'Paint spin' : rewardName(reward)
}

function fillSpins(season: SeasonDefinition) {
  const fill = (lane: SeasonDefinition['free']) => lane.map(item => item ?? { kind: 'spin' } as const)
  return { ...season, free: fill(season.free), founder: season.advanced ? fill(season.founder) : season.founder }
}

function picker(dialog: ReturnType<typeof previewDialog>, slot: Slot, slots: Slot[], change: (value: ForgeReward | null) => void) {
  const frame = createModalFrame(slot.day ? rewardLevel(slot.day, slot.lane) : 'Welcome reward', 'Choose a reward', dialog.close, 'season-picker')
  const choices = createUiSurface('section', 'season-gallery', 'dense')
  function choose(value: ForgeReward | null) {
    dialog.close()
    change(value)
  }
  if (slot.day) frame.footer.append(createMenuAction('Paint spin', 'season-choice-spin', () => choose({ kind: 'spin' })))
  if (slot.reward) frame.footer.append(createMenuAction('Clear', 'season-choice-clear', () => choose(null)))
  for (const [index, reward] of collectibles.entries()) {
    const used = slots.find(item => item !== slot && label(item.reward) === label(reward))
    const detail = used ? rewardLevel(used.day, used.lane) : 'Available'
    const tile = rewardTile(reward, detail, `season-choice-${index}`, () => choose(reward))
    tile.disabled = Boolean(used)
    choices.append(tile)
  }
  frame.body.append(choices)
  return { frame, choices }
}

export function createSeasonLineup(read: ReadFraming, current: () => SeasonDefinition, change: (season: SeasonDefinition) => void) {
  const dialog = previewDialog(() => {}, 'Choose a reward')
  const details = element('details', 'season-lineup')
  const welcome = element('div', 'season-row')
  const heading = element('summary')
  const rows = createUiSurface('div', 'season-levels', 'dense')
  details.append(heading, rows)
  function refresh() {
    const draft = current()
    const slots = seasonSlots(draft)
    const levels = slots.filter(slot => slot.day)
    const filled = levels.filter(slot => slot.reward).length
    heading.textContent = `Level rewards · ${filled}/${levels.length} slots filled`
    const fill = createMenuAction('Fill empty slots with spins', 'season-fill', () => change(fillSpins(current())))
    fill.disabled = filled === levels.length
    rows.replaceChildren(fill, element('span', '', 'Level'), element('strong', '', 'Free'))
    rows.dataset.advanced = String(draft.advanced)
    if (draft.advanced) rows.append(element('strong', '', 'Advanced'))
    for (const slot of slots) {
      const action = slot.day ? `season-slot-${slot.day}-${slot.lane}` : 'season-welcome'
      const open = () => {
        const selection = picker(dialog, slot, slots, reward => change(assignReward(current(), slot, reward)))
        dialog.show(selection.frame.overlay)
        showPublishedFraming(selection.choices, read)
      }
      const control = createMenuAction(label(slot.reward), action, open)
      const title = slot.day ? rewardLevel(slot.day, slot.lane) : 'Welcome reward'
      control.setAttribute('aria-label', `${title} · ${label(slot.reward)}`)
      if (!slot.day) welcome.replaceChildren(element('strong', '', 'Welcome reward'), control)
      else {
        if (slot.lane === 'free') rows.append(element('span', '', String(slot.day)))
        rows.append(control)
      }
    }
  }
  return { details, welcome, refresh, suspend: dialog.suspend }
}
