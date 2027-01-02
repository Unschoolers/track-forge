// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  PUSH_NOTIFICATION_EVENT_TYPES, type PushNotificationCommand, type PushNotificationOverview,
  type PushNotificationRecent,
} from '@/domain/notifications/pushNotificationContract'
import { createNotificationsWorkspace } from '@/ui/admin/notificationsWorkspace'
import { createPushNotificationPanel } from '@/ui/admin/pushNotificationPanel'
import { decodePushNotificationOverview } from '@/ui/admin/pushNotificationData'

const overview = (): PushNotificationOverview => ({
  providerConfigured: true,
  rules: PUSH_NOTIFICATION_EVENT_TYPES.map(type => ({ type, enabled: false, title: '{{name}} is here', body: 'Starts {{startsAt}}' })),
  recent: [],
})
function control<T extends HTMLElement>(host: HTMLElement, selector: string): T {
  const node = host.querySelector<T>(selector)
  if (!node) throw new Error(`Missing control: ${selector}`)
  return node
}
function input(field: HTMLInputElement | HTMLTextAreaElement, value: string) {
  field.value = value
  field.dispatchEvent(new Event('input', { bubbles: true }))
}
function manualCard(panel: HTMLElement) {
  return control<HTMLButtonElement>(panel, '[data-action="admin-push-schedule"]').closest('section') ?? panel
}
function pushJob(id: string, type: PushNotificationRecent['type'], status: PushNotificationRecent['status']): PushNotificationRecent {
  return { id, type, status, occurredAt: 1_800_000_000_000, title: 'Race weekend', body: 'Join us!' }
}

afterEach(() => vi.restoreAllMocks())

describe('Admin Notifications workspace', () => {
  it('keeps existing inbox announcements as the default and loads push only when selected', async () => {
    const inbox = vi.fn().mockResolvedValue({ audience: 17, items: [] })
    const push = vi.fn().mockResolvedValue({ ...overview(), providerConfigured: false })
    const workspace = createNotificationsWorkspace(inbox, push, () => true)
    await workspace.refresh()
    expect(workspace.element.textContent).toContain('17 eligible players')
    expect(push).not.toHaveBeenCalled()
    control<HTMLButtonElement>(workspace.element, '[data-action="admin-notifications-view-1"]').click()
    await vi.waitFor(() => expect(workspace.element.textContent).toContain('FCM credentials are not configured.'))
    expect(control<HTMLElement>(workspace.element, '.admin-announcements').hidden).toBe(true)
    expect(control<HTMLElement>(workspace.element, '.admin-push-notifications').hidden).toBe(false)
    expect(push).toHaveBeenCalledTimes(1)
  })
})

describe('automated notification rules', () => {
  it('previews event templates, rejects unsupported variables and saves only an explicit valid edit', async () => {
    const saved = { ...overview(), rules: overview().rules.map(rule =>
      rule.type === 'cup.started' ? { ...rule, enabled: true, title: '{{name}} is live' } : rule) }
    const request = vi.fn().mockResolvedValueOnce(overview()).mockResolvedValueOnce(saved)
    const panel = createPushNotificationPanel(request, () => true)
    await panel.refresh()
    const save = control<HTMLButtonElement>(panel.element, '[data-action="admin-push-save-cup.started"]')
    const rule = save.closest('article')
    if (!rule) throw new Error('Missing Cup event editor')
    expect(rule.querySelector('summary')?.textContent).toContain('Off')
    expect(rule.querySelector('.admin-message-preview')?.textContent).toContain('Example Cup is here')
    const title = control<HTMLInputElement>(rule, 'input:not([type=checkbox])')
    input(title, 'Hello {{unsupported}}')
    save.click()
    expect(title.getAttribute('aria-invalid')).toBe('true')
    expect(rule.textContent).toContain('unsupported template variable')
    expect(request).toHaveBeenCalledTimes(1)

    input(title, '{{name}} is live')
    const enabled = control<HTMLInputElement>(rule, 'input[type=checkbox]')
    enabled.checked = true
    enabled.dispatchEvent(new Event('input', { bubbles: true }))
    expect(rule.querySelector('.admin-message-preview')?.textContent).toContain('Example Cup is live')
    expect(request).toHaveBeenCalledTimes(1)
    save.click()
    await vi.waitFor(() => expect(rule.textContent).toContain('Event rule saved.'))
    expect(request).toHaveBeenLastCalledWith({ action: 'save-rule', rule: { type: 'cup.started', enabled: true, title: '{{name}} is live', body: 'Starts {{startsAt}}' } })
    expect(rule.querySelector('summary')?.textContent).toBe('Cup starts · On')
  })

  it('previews the challenger and track even when the owner customizes the challenge copy', async () => {
    const saved = overview()
    const rule = saved.rules.find(item => item.type === 'challenge.received')
    if (!rule) throw new Error('Missing challenge rule')
    rule.title = 'New challenge!'
    rule.body = 'Open Wheeligans to race.'
    const panel = createPushNotificationPanel(vi.fn().mockResolvedValue(saved), () => true)
    await panel.refresh()
    const card = control<HTMLButtonElement>(panel.element, '[data-action="admin-push-save-challenge.received"]').closest('article')
    if (!card) throw new Error('Missing challenge event editor')
    const preview = control<HTMLElement>(card, '.admin-message-preview')
    expect(preview.textContent).toContain('Racer: New challenge!')
    expect(preview.textContent).toContain('Track: Harbor District\nOpen Wheeligans to race.')
    input(control<HTMLTextAreaElement>(card, 'textarea'), 'Ready?')
    expect(preview.textContent).toContain('Track: Harbor District\nReady?')
  })

  it('does not erase unsaved event text on a background refresh', async () => {
    const request = vi.fn().mockResolvedValue(overview())
    const panel = createPushNotificationPanel(request, () => true)
    await panel.refresh()
    const save = control<HTMLButtonElement>(panel.element, '[data-action="admin-push-save-season.started"]')
    const card = save.closest('article')
    if (!card) throw new Error('Missing season event editor')
    const title = control<HTMLInputElement>(card, 'input:not([type=checkbox])')
    input(title, 'Unsaved title')
    await panel.refresh()
    expect(title.value).toBe('Unsaved title')
    expect(card.querySelector('summary')?.textContent).toContain('Unsaved')
  })

  it('rejects responses that silently omit or duplicate an event rule', () => {
    const sample = overview()
    expect(() => decodePushNotificationOverview({ ...sample, rules: sample.rules.slice(1) })).toThrow()
    expect(() => decodePushNotificationOverview({ ...sample, rules: sample.rules.map(() => sample.rules[0]) })).toThrow()
  })

  it('shows safe provider failure codes in recent push history', async () => {
    const recent = { ...pushJob('challenge-1', 'challenge.received', 'failed'),
      failureCodes: ['INVALID_ARGUMENT', 'private-token', 'INVALID_ARGUMENT', 'UNREGISTERED'], failed: 1, delivered: 0 }
    const panel = createPushNotificationPanel(vi.fn().mockResolvedValue({ ...overview(), recent: [recent] }), () => true)
    await panel.refresh()
    expect(panel.element.textContent).toContain('Delivery issue: INVALID_ARGUMENT, UNREGISTERED')
    expect(panel.element.textContent).not.toContain('private-token')
    expect(control<HTMLInputElement>(panel.element, '.admin-push-toggle input').disabled).toBe(false)
  })

  it('keeps legacy and malformed optional diagnostics from blocking the push overview', () => {
    const legacy = pushJob('challenge-1', 'challenge.received', 'failed')
    const malformed = { ...pushJob('challenge-2', 'challenge.received', 'failed'), failureCodes: { message: 'private-token' } }
    const unknown = { ...pushJob('challenge-3', 'challenge.received', 'failed'), failureCodes: ['unknown-future-code'] }
    const data = decodePushNotificationOverview({ ...overview(), recent: [legacy, malformed, unknown] })
    expect(data.recent).toEqual([legacy, pushJob('challenge-2', 'challenge.received', 'failed'),
      pushJob('challenge-3', 'challenge.received', 'failed')])
  })
})

describe('manual push broadcasts', () => {
  it('queues only after confirmation and retries an uncertain request with the identical ID and schedule', async () => {
    vi.spyOn(Date, 'now').mockReturnValue(1_800_000_000_000)
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
    const request = vi.fn<(command?: PushNotificationCommand) => Promise<unknown>>().mockResolvedValueOnce(overview()).mockRejectedValueOnce(new Error('network lost'))
    request.mockImplementationOnce(async command => {
      if (command?.action !== 'schedule') throw new Error('Expected manual broadcast')
      return { ...overview(), recent: [pushJob(command.id, 'manual', 'pending')] }
    })
    const panel = createPushNotificationPanel(request, () => true)
    await panel.refresh()
    const card = manualCard(panel.element)
    const title = control<HTMLInputElement>(card, 'input:not([type=datetime-local])')
    const body = control<HTMLTextAreaElement>(card, 'textarea')
    const time = control<HTMLInputElement>(card, 'input[type=datetime-local]')
    input(title, 'Race weekend')
    input(body, 'Join us!')
    input(time, '2027-02-03T14:30')
    const send = control<HTMLButtonElement>(card, '[data-action="admin-push-schedule"]')
    send.click()
    expect(request).toHaveBeenCalledTimes(1)
    confirm.mockResolvedValue(true)
    send.click()
    await vi.waitFor(() => expect(card.textContent).toContain('Unable to confirm broadcast.'))
    expect(title.disabled).toBe(true)
    expect(send.textContent).toBe('Retry queue request')
    expect(request.mock.calls[1]?.[0]).toMatchObject({ action: 'schedule', id: expect.any(String), title: 'Race weekend', body: 'Join us!', scheduledAt: new Date(time.value).getTime() })
    send.click()
    await vi.waitFor(() => expect(card.textContent).toContain('Broadcast queued.'))
    expect(request.mock.calls[2]?.[0]).toEqual(request.mock.calls[1]?.[0])
    expect(confirm).toHaveBeenCalledTimes(2)
    expect(title.value).toBe('')
  })

  it('only allows cancellation of a pending manual push and requires confirmation', async () => {
    const pending = pushJob('pending-1', 'manual', 'pending')
    const recent = [pending, pushJob('auto-1', 'cup.started', 'pending'), pushJob('processing-1', 'manual', 'processing')]
    const request = vi.fn().mockResolvedValueOnce({ ...overview(), recent }).mockResolvedValueOnce({
      ...overview(), recent: [{ ...pending, status: 'cancelled' }, ...recent.slice(1)],
    })
    const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
    const panel = createPushNotificationPanel(request, () => true)
    await panel.refresh()
    expect(panel.element.querySelectorAll('[data-action="admin-push-cancel"]')).toHaveLength(1)
    const cancel = control<HTMLButtonElement>(panel.element, '[data-action="admin-push-cancel"]')
    cancel.click()
    expect(request).toHaveBeenCalledTimes(1)
    confirm.mockResolvedValue(true)
    cancel.click()
    await vi.waitFor(() => expect(panel.element.textContent).toContain('Queued broadcast cancelled.'))
    expect(request).toHaveBeenLastCalledWith({ action: 'cancel', id: pending.id })
    expect(panel.element.querySelectorAll('[data-action="admin-push-cancel"]')).toHaveLength(0)
  })
})
