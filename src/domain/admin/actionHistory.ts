export const ADMIN_ACTION_CATEGORIES = ['Publication', 'Gift', 'Moderation', 'Configuration'] as const

export const ADMIN_ACTIONS = {
  'announcement-sent': ['Publication', 'Sent announcement', 'Announcements'],
  'announcement-edited': ['Publication', 'Edited announcement', 'Announcements'],
  'announcement-retracted': ['Publication', 'Retracted announcement', 'Announcements'],
  'arcade-published': ['Publication', 'Published course', 'Arcade Studio'],
  'arcade-scheduled': ['Publication', 'Scheduled course rotation', 'Arcade Studio'],
  'arcade-schedule-cancelled': ['Publication', 'Cancelled course rotation', 'Arcade Studio'],
  'arcade-withdrawn': ['Publication', 'Withdrew course', 'Arcade Studio'],
  'content-published': ['Publication', 'Published content', 'Content Studio'],
  'cup-published': ['Publication', 'Published Cup', 'Cup Studio'],
  'cup-cancelled': ['Publication', 'Cancelled scheduled Cup', 'Cup Studio'],
  'cup-renamed': ['Publication', 'Renamed Cup', 'Cup Studio'],
  'cup-initialized': ['Publication', 'Initialized automatic Cup', 'Cup Studio'],
  'cup-advanced': ['Configuration', 'Started the next Cup early', 'Cup Studio'],
  'cup-rescheduled': ['Configuration', 'Changed scheduled Cup start', 'Cup Studio'],
  'cup-end-changed': ['Configuration', 'Changed active Cup end', 'Cup Studio'],
  'racer-published': ['Publication', 'Published racer', 'Content Studio'],
  'racer-personality-changed': ['Configuration', 'Published racer personality', 'Content Studio'],
  'cup-reward-changed': ['Configuration', 'Changed Cup reward', 'Cup Studio'],
  'season-published': ['Publication', 'Published season', 'Season Studio'],
  'season-cancelled': ['Publication', 'Cancelled season', 'Season Studio'],
  'season-music-changed': ['Configuration', 'Changed home music', 'Season Studio'],
  'season-poster-changed': ['Configuration', 'Changed startup artwork', 'Season Studio'],
  'season-card-changed': ['Configuration', 'Published card artwork settings', 'Season Studio'],
  'shop-published': ['Configuration', 'Published shop terms', 'Shop Studio'],
  'account-policy-changed': ['Configuration', 'Changed account creation limits', 'Incidents & Health'],
  'gift-issued': ['Gift', 'Issued gift', 'Player gifts'],
  'gift-revoked': ['Gift', 'Revoked gift', 'Player gifts'],
  'dismissed': ['Moderation', 'Dismissed reports', 'Community moderation'],
  'track-hidden': ['Moderation', 'Hid marketplace track', 'Community moderation'],
  'cup-entry-hidden': ['Moderation', 'Hid Cup racer identity', 'Community moderation'],
  'creator-suspended': ['Moderation', 'Suspended creator', 'Community moderation'],
  'creator-unsuspended': ['Moderation', 'Reversed creator suspension', 'Community moderation'],
} as const satisfies Record<string, readonly [typeof ADMIN_ACTION_CATEGORIES[number], string, string]>

export type AdminAction = keyof typeof ADMIN_ACTIONS
export type AdminActionCategory = typeof ADMIN_ACTION_CATEGORIES[number]
export const ADMIN_ACTION_SEARCH_LIMIT = 80

export function isAdminAction(value: unknown): value is AdminAction {
  return typeof value === 'string' && Object.hasOwn(ADMIN_ACTIONS, value)
}

export function isAdminActionCategory(value: unknown): value is AdminActionCategory {
  return ADMIN_ACTION_CATEGORIES.some(category => category === value)
}

export interface AdminActionItem { at: number; action: AdminAction }
export interface AdminActionPage { items: AdminActionItem[]; cursor?: string }

export function isAdminActionItem(value: unknown): value is AdminActionItem {
  if (!value || typeof value !== 'object' || !('at' in value) || !('action' in value)) return false
  return typeof value.at === 'number' && Number.isSafeInteger(value.at) && value.at > 0 && isAdminAction(value.action)
}
