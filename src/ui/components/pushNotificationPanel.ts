import type { PushNotificationPreferencesPort, PushStatus } from '@/application/progression/pushNotificationPreferences'
import { button, createUiSurface, element } from '@/ui/dom'

const messages: Record<PushStatus, string> = {
  unavailable: 'Push messaging is not configured in this build.',
  'signed-out': 'Connect your account to receive notifications on this device.',
  off: 'Off · Receive reminders for new Cups and seasons.',
  on: 'On · Game event notifications are enabled on this device.',
  blocked: 'Your device or browser has blocked notifications. Change its notification permission.',
}

export function createPushNotificationPanel(preferences: PushNotificationPreferencesPort) {
  const root = createUiSurface('section', 'setup-section', 'dense')
  const message = element('p', 'modal-subtitle', 'Checking notification settings…')
  message.setAttribute('role', 'status')
  const feedback = element('p', 'modal-subtitle')
  feedback.setAttribute('role', 'alert')
  const action = button('Enable notifications', 'push-notifications-toggle', () => { void toggle() }, 'button button-secondary')
  action.disabled = true
  root.append(element('h3', 'setup-label', 'Game notifications'), message, action, feedback)
  let status: PushStatus = 'unavailable'
  let busy = false
  let generation = 0

  const render = () => {
    message.textContent = busy ? 'Updating notification settings…' : messages[status]
    action.textContent = status === 'on' ? 'Disable notifications' : 'Enable notifications'
    action.disabled = busy || status === 'unavailable' || status === 'signed-out'
  }
  async function readStatus(): Promise<void> {
    const started = ++generation
    const next = await preferences.status()
    if (started !== generation) return
    status = next
  }
  async function refresh(): Promise<void> {
    try { await readStatus() }
    catch {
      status = 'unavailable'
      feedback.textContent = 'Could not read notification settings.'
    }
    render()
  }
  async function toggle(): Promise<void> {
    if (busy || action.disabled) return
    busy = true
    feedback.textContent = ''
    render()
    try {
      if (status === 'on') await preferences.disable()
      else await preferences.enable()
    } catch (error) {
      feedback.textContent = error instanceof Error ? error.message : 'Could not update notification settings.'
    } finally {
      busy = false
      await refresh()
    }
  }
  void refresh()
  return { root, refresh }
}
