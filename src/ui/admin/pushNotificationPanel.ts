import { adminDialogs, reviewButton } from './adminDialog'
import {
  PUSH_NOTIFICATION_EVENT_TYPES, type PushNotificationCommand, type PushNotificationOverview, type PushNotificationRecent, type PushNotificationStatus,
} from '@/domain/notifications/pushNotificationContract'
import { createUiSurface, element } from '@/ui/dom'
import { adminStatus } from './adminComponents'
import { adminTime } from './adminTime'
import { createManualPushComposer } from './manualPushComposer'
import { decodePushNotificationOverview } from './pushNotificationData'
import { pushEventLabels, pushStatus, type PushStatusReporter, type SubmitPushCommand } from './pushNotificationFields'
import { createPushRuleEditor } from './pushRuleEditor'

type PushRequest = (command?: PushNotificationCommand) => Promise<unknown>
const deliveryLabels = {
  pending: 'Pending', processing: 'Processing', sent: 'Submitted to provider',
  failed: 'Failed', cancelled: 'Cancelled', skipped: 'Skipped',
} satisfies Record<PushNotificationStatus, string>

function deliveryStatus(item: PushNotificationRecent) {
  const tone = item.status === 'sent' ? 'healthy' : item.status === 'failed' ? 'critical' : 'neutral'
  return adminStatus(deliveryLabels[item.status], tone)
}

function pushRow(item: PushNotificationRecent, submit: SubmitPushCommand, report: PushStatusReporter) {
  const row = createUiSurface('article', 'admin-case', 'dense')
  const head = element('div', 'admin-section-heading')
  const label = item.type === 'manual' ? 'Manual broadcast' : pushEventLabels[item.type]
  head.append(element('h3', '', item.title || label), deliveryStatus(item))
  row.append(head, element('p', 'admin-muted', label), adminTime(item.occurredAt), element('p', 'admin-announcement-body', item.body))
  if (item.delivered !== undefined || item.failed !== undefined)
    row.append(element('p', 'admin-muted', `Accepted by provider: ${item.delivered ?? '—'} · Failed: ${item.failed ?? '—'}`))
  if (item.failureCodes?.length)
    row.append(element('p', 'admin-muted', `Delivery issue: ${item.failureCodes.join(', ')}`))
  if (item.type === 'manual' && item.status === 'pending') {
    row.append(reviewButton('Cancel broadcast', 'admin-push-cancel', async () => {
      if (await adminDialogs.confirm('Cancel this queued push? Notifications already handed to the delivery provider cannot be recalled.', 'Cancel broadcast'))
        void submit({ action: 'cancel', id: item.id }, report)
    }, 'tf-menu-action button-danger'))
  }
  return row
}

function successMessage(command: PushNotificationCommand) {
  if (command.action === 'save-rule') return 'Event rule saved.'
  if (command.action === 'schedule') return 'Broadcast queued. See Recent push jobs for delivery status.'
  return 'Queued broadcast cancelled.'
}

export function createPushNotificationPanel(request: PushRequest, current: () => boolean) {
  const panel = element('div', 'admin-list admin-push-notifications')
  const provider = element('p', 'admin-muted', 'Checking push configuration…')
  const { status, report } = pushStatus()
  const historyFeedback = pushStatus()
  const rules = element('div', 'admin-list')
  const history = element('div', 'admin-list')
  history.append(element('p', 'admin-empty', 'Loading push jobs…'))
  const editors = PUSH_NOTIFICATION_EVENT_TYPES.map(type => createPushRuleEditor(type, perform))
  const manual = createManualPushComposer(perform)
  const historySection = createUiSurface('section', 'admin-list', 'dense')
  historySection.append(element('h2', '', 'Recent push jobs'), historyFeedback.status, history)
  rules.append(element('h2', '', 'Automatic event notifications'),
    element('p', 'admin-muted', 'Saved rules send when matching game events occur. Only opted-in devices receive pushes.'),
    ...editors.map(editor => editor.element))
  panel.append(provider, status, rules, manual.element, historySection)
  let busy = false
  let loaded = false

  function setBusy(value: boolean) {
    busy = value
    const disabled = busy || !loaded
    for (const editor of editors) editor.setBusy(disabled)
    manual.setBusy(disabled)
    for (const control of history.querySelectorAll<HTMLButtonElement>('[data-action="admin-push-cancel"]')) control.disabled = disabled
  }

  function applyOverview(data: PushNotificationOverview, command?: PushNotificationCommand) {
    loaded = true
    provider.textContent = data.providerConfigured ? 'FCM credentials configured · Delivery runs asynchronously.' :
      'FCM credentials are not configured. Delivery is unavailable until Firebase is configured in Azure.'
    for (const rule of data.rules) editors.find(editor => editor.type === rule.type)?.sync(rule, command?.action === 'save-rule' && command.rule.type === rule.type)
    if (command?.action === 'schedule') manual.complete(command.id)
    else manual.reconcile(data.recent)
    history.replaceChildren(...data.recent.map(item => pushRow(item, perform, historyFeedback.report)))
    if (!data.recent.length) history.append(element('p', 'admin-empty', 'No push jobs recorded yet.'))
  }

  async function perform(command?: PushNotificationCommand, result: PushStatusReporter = report): Promise<void> {
    if (busy || !current()) return
    setBusy(true)
    result(command ? 'Saving…' : 'Loading push notifications…')
    try {
      const overview = decodePushNotificationOverview(command ? await request(command) : await request())
      if (!current()) return
      applyOverview(overview, command)
      if (command) result(successMessage(command), false, true)
      else result('')
    } catch (error) {
      if (!current()) return
      const message = error instanceof Error ? error.message : 'Push notifications unavailable.'
      result(command?.action === 'schedule' ? `Unable to confirm broadcast. Retry the same request. ${message}` : message, true)
      if (!command) provider.textContent = 'Unable to refresh push configuration.'
    } finally { setBusy(false) }
  }

  setBusy(false)
  return { element: panel, refresh: () => perform() }
}
