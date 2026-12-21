import { CAR_SPECS } from '@/domain/config'
import { FORGE_PASS, SEASON_CHAMPIONSHIP } from '@/domain/progression/winterEdition'
import type { AdminCupCalendarSlot, AdminCupSeasonSummary } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle, cupExtraReward } from '@/domain/race/weeklyCupConfiguration'
import { element } from '@/ui/dom'
import { adminStatus } from './adminComponents'
import { scheduleRacerName } from './cupScheduleArt'
import './cupScheduleSummary.css'

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** Championship membership follows the nominal Cup ID, even after a schedule change. */
export function seasonWeekLabel(week: number, range?: string, summary?: AdminCupSeasonSummary): string {
  if (summary) return range ? `Week ${summary.week} · ${range}` : `${summary.title} · Week ${summary.week} of ${summary.total}`
  const weeks: readonly number[] = SEASON_CHAMPIONSHIP.weeks
  const index = weeks.indexOf(week)
  if (index < 0) return 'No season assigned'
  return range ? `Week ${index + 1} · ${range}` : `${FORGE_PASS.title} · Week ${index + 1} of ${weeks.length}`
}

function dateRange(startsAt: number, endsAt: number): string {
  if (new Date(startsAt).getFullYear() !== new Date(endsAt).getFullYear()) {
    return `${dates.format(startsAt)} – ${dates.format(endsAt)}`
  }
  return dates.formatRange(startsAt, endsAt)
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
  skinLabel: (id: string) => string, view: 'cup' | { readonly week: number }) {
  const { configuration } = slot
  const cup = configuration.snapshot
  const window = configuration.effectiveWindow ?? cup
  const rounds = cup.trackIds.length
  const row = element('span', 'admin-schedule-row')
  const header = element('span', 'admin-schedule-header')
  const range = dateRange(window.startsAt, window.endsAt)
  const label = view === 'cup' ? seasonWeekLabel(cup.week, undefined, slot.season) : `Week ${view.week} · ${range}`
  const season = element('span', 'admin-schedule-season', label)
  header.append(season, stateBadge(slot, current))
  const copy = element('span', 'admin-schedule-copy')
  const car = CAR_SPECS[cup.car].name
  const racer = slot.racerReward || configuration.racerReward ? scheduleRacerName(slot) : 'Standard racer'
  const count = `${rounds} ${rounds === 1 ? 'round' : 'rounds'}`
  copy.append(element('strong', '', cupDisplayTitle(configuration)))
  if (view === 'cup') copy.append(element('span', 'admin-schedule-window', `${range} · ${count}`))
  copy.append(element('span', 'admin-schedule-pair', `${car} · ${racer}`))
  const extra = cupExtraReward(configuration)
  if (extra) {
    const label = skinLabel(extra.skinId).replace(/ · [a-f0-9]{8}$/, '')
    copy.append(element('span', 'admin-schedule-prize', `Top ${extra.topRank} · ${label}`))
  }
  row.append(header, copy, art)
  return row
}
