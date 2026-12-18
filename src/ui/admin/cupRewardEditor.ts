import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupExtraReward, isVerifiedCup } from '@/domain/race/weeklyCupConfiguration'
import { validCupReward } from '@/domain/race/weeklyEvents'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { button, element } from '@/ui/dom'

export function compatibleCupSkins(car: string) {
  return Object.entries(VEHICLE_SKINS).filter(([, definition]) => definition.car === car)
}

function option(label: string, value: string) {
  const entry = element('option', '', label)
  entry.value = value
  return entry
}

function field(label: string, control: HTMLElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(control)
  return wrapper
}

export function createCupRewardEditor(slot: AdminCupCalendarSlot, current: () => boolean,
  apply: (body: Record<string, unknown>) => void): HTMLElement | undefined {
  const { configuration, admission } = slot
  const { snapshot, revision } = configuration
  if (!slot.rewardAdditionAvailable || configuration.source !== 'published' || !isVerifiedCup(snapshot) ||
      (admission !== 'open' && admission !== 'locked') || cupExtraReward(configuration)) return
  const skins = compatibleCupSkins(snapshot.car)
  if (!skins.length) return
  const details = element('details')
  const skin = element('select', 'admin-announcement-input')
  skin.append(...skins.map(([id, definition]) => option(definition.label, id)))
  const rank = element('select', 'admin-announcement-input')
  rank.append(...[1, 2, 3].map(value => option(`Top ${value}`, String(value))))
  rank.value = '3'
  const save = button('Add podium reward', 'admin-cup-add-podium-reward', () => {
    if (!current()) return
    const extraReward = { skinId: skin.value, topRank: Number(rank.value) }
    if (!validCupReward(extraReward, snapshot.car)) return
    const name = VEHICLE_SKINS[extraReward.skinId].label
    if (window.confirm(`Add ${name} for the Top ${extraReward.topRank} at Cup end? This cannot be removed. Existing results and practice stay intact.`) && current())
      apply({ action: 'add-podium-reward', week: snapshot.week, revision, extraReward, confirmed: true })
  }, 'tf-menu-action')
  details.append(element('summary', '', 'Add special reward'),
    element('p', 'admin-muted', 'Add a permanent skin to the podium prizes. Legendary racer cards and existing results stay unchanged.'),
    field('Vehicle skin', skin), field('Reward placement', rank), save)
  return details
}
