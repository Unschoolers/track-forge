import {
  inArcadeScheduleWindow, MAX_ARCADE_SCHEDULE_DAYS, MAX_ARCADE_SCHEDULE_PER_GAME,
  type ArcadeCard, type ArcadeDraft, type ArcadeScheduled,
} from '@/domain/playground/arcade'
import { element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const MINUTE_MS = 60_000

export type ArcadeScheduleProposal =
  | { action: 'schedule'; draft: ArcadeDraft; startsAt: number; prior: ArcadeCard | undefined }
  | { action: 'cancel'; target: ArcadeScheduled }

function localTime(at: number): string {
  return new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
}

export function arcadeUtcTime(at: number): string {
  const utc = new Date(at).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'UTC' })
  return `${utc} UTC`
}

function scheduledRow(item: ArcadeScheduled, ask: (proposal: ArcadeScheduleProposal, trigger: HTMLElement) => void) {
  const row = element('li', 'arcade-schedule-row')
  const time = element('time', 'admin-muted', `${localTime(item.startsAt)} · ${arcadeUtcTime(item.startsAt)}`)
  time.dateTime = new Date(item.startsAt).toISOString()
  const detail = element('div')
  detail.append(element('strong', '', item.name), time)
  const cancel = createMenuAction('Cancel rotation', 'arcade-cancel-rotation', () => ask({ action: 'cancel', target: item }, cancel))
  cancel.setAttribute('aria-label', `Cancel rotation for ${item.name} on ${localTime(item.startsAt)}`)
  row.append(detail, cancel)
  return row
}

function scheduledInstant(value: string): number {
  const instant = new Date(value)
  const at = instant.getTime()
  if (!inArcadeScheduleWindow(at, Date.now())) return Number.NaN
  // Reject local times skipped by daylight saving instead of scheduling a different hour.
  const local = new Date(at - instant.getTimezoneOffset() * MINUTE_MS).toISOString()
  return local.startsWith(value) ? at : Number.NaN
}

export function createArcadeSchedule(
  upcoming: readonly ArcadeScheduled[],
  current: ArcadeCard | undefined,
  ask: (proposal: ArcadeScheduleProposal, trigger: HTMLElement) => void,
) {
  const details = element('details', 'arcade-schedule')
  const label = upcoming.length ? `Schedule · ${upcoming.length} upcoming` : 'Schedule'
  const starts = element('input', 'admin-announcement-input')
  starts.type = 'datetime-local'
  const field = element('label', 'admin-announcement-field')
  field.append(element('span', '', 'Start date and time (local)'), starts)
  const equivalent = statusText('admin-muted')
  let draft: ArcadeDraft | undefined

  const add = createMenuAction('Schedule course', 'arcade-schedule-course', () => {
    const startsAt = scheduledInstant(starts.value)
    if (!draft || !Number.isFinite(startsAt)) return update()
    const prior = upcoming.findLast(item => item.startsAt < startsAt) ?? current
    ask({ action: 'schedule', draft, startsAt, prior }, add)
  }, 'primary')

  function update() {
    const at = scheduledInstant(starts.value)
    const inWindow = Number.isFinite(at)
    const duplicate = upcoming.some(item => item.startsAt === at)
    const full = upcoming.length >= MAX_ARCADE_SCHEDULE_PER_GAME
    add.disabled = !draft || !inWindow || duplicate || full
    if (full) equivalent.textContent = 'The schedule for this game is full.'
    else if (duplicate) equivalent.textContent = 'This game already has a rotation at that time.'
    else if (inWindow) equivalent.textContent = arcadeUtcTime(at)
    else equivalent.textContent = `Choose a future time within ${MAX_ARCADE_SCHEDULE_DAYS} days.`
  }

  starts.addEventListener('input', update)
  const list = element('ul', 'arcade-schedule-list')
  list.append(...upcoming.map(item => scheduledRow(item, ask)))
  details.append(element('summary', '', label), field, equivalent, add)
  if (upcoming.length) details.append(list)
  update()
  return { element: details, select(item: ArcadeDraft | undefined) { draft = item; update() } }
}
