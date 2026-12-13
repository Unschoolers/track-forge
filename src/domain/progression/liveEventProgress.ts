import { announcementId } from './inbox.js'
import { decodeLiveChallenge, type LiveEventProgress } from './liveChallenge.js'

export function decodeLiveEventProgress(raw: unknown): LiveEventProgress | null {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return null
  const value = raw as Record<string, unknown>
  if (!announcementId(value.id) ||
      typeof value.title !== 'string' || !value.title.trim() || value.title.length > 100 ||
      typeof value.startsAt !== 'number' || !Number.isSafeInteger(value.startsAt) || value.startsAt < 0 ||
      typeof value.count !== 'number' || !Number.isSafeInteger(value.count) || value.count < 0 ||
      typeof value.claimed !== 'boolean') return null
  const challenge = decodeLiveChallenge(value.challenge)
  if (!challenge || value.count > challenge.target || (value.claimed && value.count !== challenge.target)) return null
  return { id: value.id, title: value.title, startsAt: value.startsAt, challenge, count: value.count, claimed: value.claimed }
}

export function decodeLiveEvents(value: unknown): LiveEventProgress[] | null {
  if (!Array.isArray(value)) return null
  const events: LiveEventProgress[] = []
  const seen = new Set<string>()
  for (const candidate of value) {
    const event = decodeLiveEventProgress(candidate)
    if (!event || seen.has(event.id)) return null
    seen.add(event.id)
    events.push(event)
  }
  return events
}
