import {
  isPushNotificationTemplate, PUSH_NOTIFICATION_BODY_LIMIT, PUSH_NOTIFICATION_TITLE_LIMIT,
  renderPushNotificationTemplate, type PushNotificationCommand, type PushNotificationEventType,
} from '@/domain/notifications/pushNotificationContract'
import { createUiSurface, element } from '@/ui/dom'
import { confirmStatus } from './adminFeedback'

export type PushStatusReporter = (message: string, error?: boolean, confirmed?: boolean) => void
export type SubmitPushCommand = (command: PushNotificationCommand, report: PushStatusReporter) => Promise<void>

export const pushEventLabels = {
  'cup.started': 'Cup starts',
  'cup.ending': 'Cup ends within 24 hours',
  'season.started': 'Season starts',
  'challenge.received': 'Challenge received',
  'friend_request.received': 'Friend request received',
} satisfies Record<PushNotificationEventType, string>

export function pushStatus() {
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const report: PushStatusReporter = (message, error = false, confirmed = false) => {
    status.classList.toggle('admin-announcement-error-summary', error)
    if (confirmed) confirmStatus(status, message)
    else status.textContent = message
  }
  return { status, report }
}

export function pushField(label: string, input: HTMLInputElement | HTMLTextAreaElement) {
  const wrapper = element('label', 'admin-announcement-field', label)
  wrapper.append(input)
  return wrapper
}

export function createPushMessageFields() {
  const title = element('input', 'admin-announcement-input')
  title.required = true
  title.maxLength = PUSH_NOTIFICATION_TITLE_LIMIT
  const body = element('textarea', 'admin-announcement-input')
  body.required = true
  body.maxLength = PUSH_NOTIFICATION_BODY_LIMIT
  body.rows = 3
  const fields = element('div', 'admin-announcement-fields')
  fields.append(pushField('Title', title), pushField('Message', body))
  return { title, body, fields }
}

type MessageFields = ReturnType<typeof createPushMessageFields>

export function pushMessageError(fields: MessageFields, templates: boolean): string {
  const errors = [messageError(fields.title, 'title', templates), messageError(fields.body, 'message', templates)]
  return errors.filter(Boolean).join(' ')
}

function messageError(field: HTMLInputElement | HTMLTextAreaElement, label: string, templates: boolean): string {
  const value = field.value.trim()
  let error = ''
  if (!value) error = `Enter a ${label}.`
  else if (value.length > field.maxLength) error = `The ${label} exceeds ${field.maxLength} characters.`
  else if (templates && !isPushNotificationTemplate(value)) error = `The ${label} has an unsupported template variable.`
  if (error) field.setAttribute('aria-invalid', 'true')
  else field.removeAttribute('aria-invalid')
  return error
}

export function createPushPreview(fields: MessageFields, variables?: Record<string, string>) {
  const preview = createUiSurface('div', 'admin-message-preview', 'dense')
  const title = element('strong')
  const body = element('p', 'admin-announcement-body')
  preview.append(element('p', 'admin-muted', variables ? 'Example notification' : 'Notification preview'), title, body)
  function update() {
    const render = (value: string) => variables ? renderPushNotificationTemplate(value, variables) : value
    title.textContent = render(fields.title.value).trim().slice(0, PUSH_NOTIFICATION_TITLE_LIMIT) || 'Notification title'
    body.textContent = render(fields.body.value).trim().slice(0, PUSH_NOTIFICATION_BODY_LIMIT) || 'Notification message'
  }
  for (const field of [fields.title, fields.body]) field.addEventListener('input', update)
  update()
  return { element: preview, update }
}
