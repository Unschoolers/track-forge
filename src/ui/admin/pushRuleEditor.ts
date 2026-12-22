import type { PushNotificationEventType, PushNotificationRule } from '@/domain/notifications/pushNotificationContract'
import { button, createUiSurface, element } from '@/ui/dom'
import { createPushMessageFields, createPushPreview, pushEventLabels, pushMessageError, pushStatus, type SubmitPushCommand } from './pushNotificationFields'

function sameRule(left: PushNotificationRule, right: PushNotificationRule): boolean {
  return left.type === right.type && left.enabled === right.enabled && left.title === right.title && left.body === right.body
}

export function createPushRuleEditor(type: PushNotificationEventType, submit: SubmitPushCommand) {
  const card = createUiSurface('article', 'admin-case', 'dense')
  const details = element('details')
  const summary = element('summary', '', pushEventLabels[type])
  const enabled = element('input')
  enabled.type = 'checkbox'
  const toggle = element('label', 'admin-push-toggle', 'Enable automatic push')
  toggle.prepend(enabled)
  const fields = createPushMessageFields()
  const preview = createPushPreview(fields, {
    name: type === 'season.started' ? 'Example season' : 'Example Cup',
    startsAt: 'Jan 1, 18:00 UTC', endsAt: 'Jan 8, 18:00 UTC',
  })
  const { status, report } = pushStatus()
  const save = button('Save event rule', `admin-push-save-${type}`, () => { void apply() }, 'tf-menu-action tf-menu-action--primary')
  const reset = button('Restore saved values', `admin-push-reset-${type}`, restore, 'tf-menu-action')
  const actions = element('div', 'admin-actions')
  actions.append(save, reset)
  const form = element('div', 'admin-push-form')
  fields.fields.prepend(toggle, element('p', 'admin-muted', 'Templates: {{name}}, {{startsAt}}, {{endsAt}}.'))
  form.append(fields.fields, preview.element)
  details.append(summary, form, status, actions)
  card.append(details)
  let saved: PushNotificationRule | undefined
  let busy = true

  function draft(): PushNotificationRule {
    return { type, enabled: enabled.checked, title: fields.title.value.trim(), body: fields.body.value.trim() }
  }

  function update() {
    const dirty = saved !== undefined && !sameRule(saved, draft())
    summary.textContent = `${pushEventLabels[type]}${saved ? saved.enabled ? ' · On' : ' · Off' : ''}${dirty ? ' · Unsaved' : ''}`
    enabled.disabled = fields.title.disabled = fields.body.disabled = busy || !saved
    save.disabled = reset.disabled = busy || !dirty
    preview.update()
  }

  function restore() {
    if (!saved) return
    enabled.checked = saved.enabled
    fields.title.value = saved.title
    fields.body.value = saved.body
    fields.title.removeAttribute('aria-invalid')
    fields.body.removeAttribute('aria-invalid')
    report('')
    update()
  }

  function sync(rule: PushNotificationRule, force = false) {
    const preserve = saved !== undefined && !force && !sameRule(saved, draft())
    saved = rule
    if (preserve) update()
    else restore()
  }

  async function apply() {
    if (save.disabled) return
    const error = pushMessageError(fields, true)
    if (error) { report(error, true); return }
    await submit({ action: 'save-rule', rule: draft() }, report)
  }

  for (const field of [enabled, fields.title, fields.body]) field.addEventListener('input', update)
  update()
  return { element: card, type, sync, setBusy: (value: boolean) => { busy = value; update() } }
}
