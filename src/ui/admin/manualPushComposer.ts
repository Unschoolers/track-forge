import { adminDialogs } from './adminDialog'
import { adminField } from './adminComponents'
import {
  PUSH_NOTIFICATION_MAX_SCHEDULE_MS, type PushNotificationCommand, type PushNotificationRecent,
} from '@/domain/notifications/pushNotificationContract'
import { button, createUiSurface, element } from '@/ui/dom'
import { createPushMessageFields, createPushPreview, pushMessageError, pushStatus, type SubmitPushCommand } from './pushNotificationFields'

type ScheduleCommand = Extract<PushNotificationCommand, { action: 'schedule' }>

function createScheduleField() {
  const input = element('input', 'admin-announcement-input')
  input.type = 'datetime-local'
  const note = element('p', 'admin-muted')
  function update() {
    const timestamp = new Date(input.value).getTime()
    note.textContent = input.value && Number.isFinite(timestamp) ? `UTC · ${new Date(timestamp).toISOString()}` : 'Leave blank to queue for immediate delivery.'
  }
  function time(now: number) {
    const timestamp = input.value ? new Date(input.value).getTime() : now
    const valid = !input.validity.badInput && Number.isSafeInteger(timestamp) && timestamp >= now && timestamp <= now + PUSH_NOTIFICATION_MAX_SCHEDULE_MS
    if (valid) input.removeAttribute('aria-invalid')
    else input.setAttribute('aria-invalid', 'true')
    return valid ? timestamp : undefined
  }
  input.addEventListener('input', () => { input.removeAttribute('aria-invalid'); update() })
  update()
  return { element: adminField('Schedule (local time, optional)', input), input, note, update, time }
}

export function createManualPushComposer(submit: SubmitPushCommand) {
  const card = createUiSurface('section', 'admin-case', 'dense')
  const details = element('details')
  const fields = createPushMessageFields()
  const schedule = createScheduleField()
  const preview = createPushPreview(fields)
  const { status, report } = pushStatus()
  const send = button('Queue broadcast', 'admin-push-schedule', () => { void apply() }, 'tf-menu-action tf-menu-action--primary')
  const discard = button('Discard local retry', 'admin-push-discard', () => { void discardRetry() }, 'tf-menu-action')
  const actions = element('div', 'admin-actions')
  actions.append(send, discard)
  const form = element('div', 'admin-push-form')
  fields.fields.append(schedule.element, schedule.note)
  form.append(fields.fields, preview.element)
  details.append(element('summary', '', 'Manual push broadcast'), element('p', 'admin-muted', 'Send a plain notification to opted-in devices. This does not create an inbox announcement or attach rewards.'),
    form, status, actions)
  card.append(details)
  let pending: ScheduleCommand | undefined
  let busy = true

  function update() {
    fields.title.disabled = fields.body.disabled = schedule.input.disabled = busy || pending !== undefined
    send.disabled = busy
    send.textContent = pending ? 'Retry queue request' : 'Queue broadcast'
    discard.hidden = pending === undefined
    discard.disabled = busy
  }

  function clear() {
    pending = undefined
    fields.title.value = fields.body.value = schedule.input.value = ''
    for (const field of [fields.title, fields.body, schedule.input]) field.removeAttribute('aria-invalid')
    preview.update()
    schedule.update()
    update()
  }

  async function discardRetry() {
    if (!pending || !await adminDialogs.confirm('Discard this local retry? This does not cancel a broadcast that may already have been queued. Check Recent push jobs before queueing another.', 'Discard retry')) return
    clear()
    report('Local retry discarded. Check Recent push jobs for accepted requests.')
  }

  async function apply() {
    if (busy) return
    if (!pending) {
      const error = pushMessageError(fields, false)
      const scheduledAt = schedule.time(Date.now())
      if (error || scheduledAt === undefined) { report(error || 'Choose a future time within 90 days, or leave the schedule blank.', true); return }
      const time = schedule.input.value ? ` at ${new Date(scheduledAt).toISOString()}` : ' as soon as possible'
      if (!await adminDialogs.confirm(`Queue this push broadcast to opted-in devices${time}?`, 'Queue broadcast')) return
      pending = { action: 'schedule', id: crypto.randomUUID(), title: fields.title.value.trim(), body: fields.body.value.trim(), scheduledAt }
    }
    await submit(pending, report)
  }

  function complete(id: string) {
    if (pending?.id === id) clear()
  }

  function reconcile(recent: readonly PushNotificationRecent[]) {
    if (!pending || !recent.some(item => item.id === pending?.id && item.type === 'manual')) return
    clear()
    report('Broadcast is recorded. See Recent push jobs for delivery status.', false, true)
  }

  update()
  return { element: card, complete, reconcile, setBusy: (value: boolean) => { busy = value; update() } }
}
