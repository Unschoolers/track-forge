import { CAR_SPECS } from '@/domain/config'
import { FORGE_PASS, SEASON_CHAMPIONSHIP } from '@/domain/progression/winterEdition'
import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle, cupExtraReward } from '@/domain/race/weeklyCupConfiguration'
import { element } from '@/ui/dom'
import { adminStatus } from './adminComponents'
import { cupSkinLabel } from './contentStudio/cupSkinChoices'
import { scheduleRacerName } from './cupScheduleArt'
import './cupScheduleSummary.css'

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** Championship membership follows the nominal Cup ID, even after a schedule change. */
export function seasonWeekLabel(week: number): string {
  const weeks: readonly number[] = SEASON_CHAMPIONSHIP.weeks
  const index = weeks.indexOf(week)
  return index < 0 ? 'No season assigned' : `${FORGE_PASS.title} · Week ${index + 1} of ${weeks.length}`
}

export function scheduleState(slot: AdminCupCalendarSlot, current: boolean) {
  if (slot.admission === 'unpublished') return 'Unpublished'
  if (slot.admission === 'automatic') return 'Automatic forecast'
  if (slot.admission === 'closed' || slot.verification?.closure === 'frozen') return 'Closed'
  if (slot.verification?.closure === 'finalizing') return 'Finalizing'
  if (current) return 'Live'
  return slot.admission === 'locked' ? 'Results locked' : 'Scheduled'
}

function stateBadge(slot: AdminCupCalendarSlot, current: boolean) {
  const state = scheduleState(slot, current)
  if (state === 'Live') return adminStatus(state, 'healthy')
  if (state === 'Unpublished' || state === 'Automatic forecast') return adminStatus(state, 'attention')
  return adminStatus(state, 'neutral')
}

export function cupScheduleSummary(slot: AdminCupCalendarSlot, current: boolean, art: HTMLElement,
  skinLabel: (id: string) => string = cupSkinLabel) {
  const { configuration } = slot
  const cup = configuration.snapshot
  const window = configuration.effectiveWindow ?? cup
  const rounds = cup.trackIds.length
  const row = element('span', 'admin-schedule-row')
  const header = element('span', 'admin-schedule-header')
  const season = element('span', 'admin-schedule-season', seasonWeekLabel(cup.week))
  header.append(season, stateBadge(slot, current))
  const copy = element('span', 'admin-schedule-copy')
  const range = dates.formatRange(window.startsAt, window.endsAt)
  const car = CAR_SPECS[cup.car].name
  const racer = slot.racerReward || configuration.racerReward ? scheduleRacerName(slot) : 'Standard racer'
  copy.append(element('strong', '', cupDisplayTitle(configuration)),
    element('span', 'admin-schedule-window', `${range} · ${rounds} ${rounds === 1 ? 'round' : 'rounds'}`),
    element('span', 'admin-schedule-pair', `${car} · ${racer}`))
  const extra = cupExtraReward(configuration)
  if (extra) {
    const label = skinLabel(extra.skinId).replace(/ · [a-f0-9]{8}$/, '')
    copy.append(element('span', 'admin-schedule-prize', `Top ${extra.topRank} · ${label}`))
  }
  row.append(header, copy, art)
  return row
}
