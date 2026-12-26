import type { InboxEvent } from '../../../../src/domain/progression/inbox.js'
import { digest } from '../tracks/trackBackup.js'

const TIMESTAMP_DIGITS = 13

export function inboxMessageId(kind: InboxEvent['kind'], sourceId: string, createdAt: number): string {
  const hash = digest(JSON.stringify([kind, sourceId]))
  return `${String(createdAt).padStart(TIMESTAMP_DIGITS, '0')}:${hash}`
}
