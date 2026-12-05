import type { Report } from './publicContentSafety.js'
import { digest } from './trackBackup.js'

const DAY = 86_400_000
const urgentReasons = new Set(['harassment', 'sexual', 'privacy'])
export type ReviewPriority = 'urgent' | 'review' | 'monitor'
export type ModerationLookup =
  | { scope: 'creator'; creatorKey: string }
  | { scope: 'content'; trackId: string; revision: string; cupBoardId?: string }

export function moderationLookup(report: Report): ModerationLookup {
  if (report.kind === 'creator' && !report.cupLegacy) return { scope: 'creator', creatorKey: report.creatorKey }
  return report.cupBoardId
    ? { scope: 'content', trackId: report.trackId, revision: report.revision, cupBoardId: report.cupBoardId }
    : { scope: 'content', trackId: report.trackId, revision: report.revision }
}
export function moderationCaseId(report: Report): string {
  // A creator case can span both surfaces, but legacy Cup rows have no shared identity.
  if (report.kind === 'creator' && !report.cupLegacy)
    return digest(JSON.stringify(['creator', report.creatorKey]))
  return digest(JSON.stringify(['content', report.cupBoardId ?? '', report.trackId, report.revision]))
}
export function moderationCases(reports: readonly Report[], now: number) {
  const grouped = new Map<string, Report[]>()
  for (const report of reports) {
    if (report.review !== 'pending') continue
    const id = moderationCaseId(report)
    const group = grouped.get(id) ?? []
    group.push(report)
    grouped.set(id, group)
  }
  return [...grouped].map(([id, members]) => {
    const ordered = [...members].sort((a, b) => a.createdAt - b.createdAt || a.userId.localeCompare(b.userId) || a.id.localeCompare(b.id))
    const first = ordered[0]
    if (!first) throw new Error('Moderation case has no members.')
    const distinct = (since: number) => new Set(ordered.filter(row => row.createdAt >= since && row.createdAt <= now).map(row => row.userId)).size
    const reporters24h = distinct(now - DAY)
    const reporters7d = distinct(now - 7 * DAY)
    // Below-threshold cases are still reviewed within 48 hours; serious categories bypass the threshold.
    const urgent = ordered.some(row => urgentReasons.has(row.reason))
    const requested = [...new Set(ordered.flatMap(row => row.requestedReview ? [row.requestedReview] : []))]
    const priority: ReviewPriority = urgent ? 'urgent' : requested.length || reporters24h >= 10 ||
      reporters7d >= 20 || first.createdAt <= now - 2 * DAY ? 'review' : 'monitor'
    const scope = first.kind === 'creator' && !first.cupLegacy ? 'creator' : first.cupBoardId ? 'cup-entry' : 'track'
    return { id, priority, scope, reporters24h, reporters7d, reporters: distinct(-Infinity), oldest: first.createdAt,
      reasons: [...new Set(ordered.map(row => row.reason))], requested, members: ordered }
  }).sort((a,b) => ['urgent','review','monitor'].indexOf(a.priority) - ['urgent','review','monitor'].indexOf(b.priority) || a.oldest-b.oldest || a.id.localeCompare(b.id))
}
