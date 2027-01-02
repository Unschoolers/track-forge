import { element } from '@/ui/dom'
import { createAnnouncementPanel } from './announcementPanel'
import { createPushNotificationPanel } from './pushNotificationPanel'
import { createStudioNavigation } from './studioNavigation'
import './pushNotifications.css'

export function createNotificationsWorkspace(inboxRequest: Parameters<typeof createAnnouncementPanel>[0],
  pushRequest: Parameters<typeof createPushNotificationPanel>[0], current: () => boolean) {
  const panel = element('div', 'admin-list')
  let selected = 0
  const inbox = createAnnouncementPanel(inboxRequest, () => current() && selected === 0)
  const push = createPushNotificationPanel(pushRequest, current)
  const views = [inbox.element, push.element]
  const navigation = createStudioNavigation(views, ['Inbox announcements', 'Push notifications'], 0, 'notifications', index => {
    selected = index
    void refresh()
  })
  panel.append(navigation.element, ...views)
  function refresh(): Promise<void> {
    return selected === 0 ? inbox.refresh() : push.refresh()
  }
  function showPush() {
    if (selected === 1) return
    selected = 1
    navigation.show(selected)
    void refresh()
  }
  return { element: panel, refresh, showPush }
}
