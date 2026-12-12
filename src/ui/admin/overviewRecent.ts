import { button, createUiSurface, element } from '@/ui/dom'
import './overviewRecent.css'

type Route = 'market' | 'inbox'
type Request = (route: Route, body?: Record<string, unknown>) => Promise<unknown>
interface PublishedTrack {
  name: string
  author: string
  publishedAt: number
  shortCode?: string
  score: number
  hidden: boolean
}
interface Announcement {
  title: string
  createdAt: number
  sprayCans: number
  audience: number
  state: string
}

function object(value: unknown): Record<string, unknown> | undefined {
  return value !== null && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}
function decodeTracks(value: unknown): PublishedTrack[] {
  const items = object(value)?.items
  if (!Array.isArray(items)) throw new Error('Invalid marketplace response.')
  return items.slice(0, 3).map(value => {
    const row = object(value)
    if (!row || typeof row.name !== 'string' || typeof row.author !== 'string' ||
        typeof row.publishedAt !== 'number' || !Number.isFinite(row.publishedAt) ||
        typeof row.score !== 'number' || !Number.isFinite(row.score) || typeof row.hidden !== 'boolean') {
      throw new Error('Invalid marketplace response.')
    }
    return { name: row.name, author: row.author, publishedAt: row.publishedAt,
      ...(typeof row.shortCode === 'string' ? { shortCode: row.shortCode } : {}), score: row.score, hidden: row.hidden }
  })
}
function decodeAnnouncements(value: unknown): Announcement[] {
  const items = object(value)?.items
  if (!Array.isArray(items)) throw new Error('Invalid announcement response.')
  return items.slice(0, 3).map(value => {
    const row = object(value)
    if (!row || typeof row.title !== 'string' ||
        typeof row.createdAt !== 'number' || !Number.isFinite(row.createdAt) ||
        typeof row.sprayCans !== 'number' || typeof row.audience !== 'number' ||
        typeof row.state !== 'string') throw new Error('Invalid announcement response.')
    return { title: row.title, createdAt: row.createdAt,
      sprayCans: row.sprayCans, audience: row.audience, state: row.state }
  })
}
function date(value: number): string {
  return new Date(value).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' })
}
/** Dense summaries use the APIs' established descending order and never hydrate track payloads. */
export function overviewRecent(request: Request, open: (id: string) => void): HTMLElement {
  const root = createUiSurface('section', 'admin-overview-recent', 'dense')
  root.setAttribute('aria-label', 'Recent community content')
  const tracks = createUiSurface('section', 'admin-overview-recent-section', 'dense')
  const announcements = createUiSurface('section', 'admin-overview-recent-section', 'dense')
  const tracksTitle = element('h2', '', 'Published tracks')
  tracksTitle.id = 'admin-overview-recent-tracks-title'
  tracks.setAttribute('aria-labelledby', tracksTitle.id)
  const announcementsTitle = element('h2', '', 'Announcements')
  announcementsTitle.id = 'admin-overview-recent-announcements-title'
  announcements.setAttribute('aria-labelledby', announcementsTitle.id)
  const tracksRows = element('div', 'admin-overview-recent-rows')
  const announcementRows = element('div', 'admin-overview-recent-rows')
  const tracksStatus = element('p', 'admin-muted', 'Loading published tracks…')
  tracksStatus.setAttribute('role', 'status')
  const announcementsStatus = element('p', 'admin-muted', 'Loading announcements…')
  announcementsStatus.setAttribute('role', 'status')
  tracks.append(tracksTitle, tracksStatus, tracksRows,
    button('Open marketplace', 'admin-overview-recent-market', () => open('market'), 'tf-menu-action'))
  announcements.append(announcementsTitle, announcementsStatus, announcementRows,
    button('Open notifications', 'admin-overview-recent-announcements', () => open('announcements'), 'tf-menu-action'))
  root.append(tracks, announcements)

  void request('market', { action: 'list' }).then(value => {
    const items = decodeTracks(value)
    tracksRows.replaceChildren()
    if (!items.length) tracksRows.append(element('p', 'admin-empty', 'No published tracks yet.'))
    for (const item of items) {
      const row = createUiSurface('article', 'admin-overview-recent-row', 'dense')
      row.append(element('strong', '', item.name), element('p', 'admin-muted',
        `${item.author} · ${item.shortCode ?? 'No code'} · ${item.score} votes${item.hidden ? ' · Hidden' : ''}`),
      element('time', 'admin-muted', date(item.publishedAt)))
      tracksRows.append(row)
    }
    tracksStatus.textContent = `${items.length} publication${items.length === 1 ? '' : 's'} shown.`
  }).catch(error => {
    tracksRows.replaceChildren()
    tracksStatus.textContent = error instanceof Error ? error.message : 'Marketplace unavailable.'
    tracksStatus.setAttribute('role', 'alert')
  })

  void request('inbox').then(value => {
    const items = decodeAnnouncements(value)
    announcementRows.replaceChildren()
    if (!items.length) announcementRows.append(element('p', 'admin-empty', 'No announcements yet.'))
    for (const item of items) {
      const row = createUiSurface('article', 'admin-overview-recent-row', 'dense')
      row.append(element('strong', '', item.title),
        element('p', 'admin-muted', `${date(item.createdAt)} · ${item.audience} eligible · ${item.sprayCans} cans · ${item.state}`))
      announcementRows.append(row)
    }
    announcementsStatus.textContent = `${items.length} announcement${items.length === 1 ? '' : 's'} shown.`
  }).catch(error => {
    announcementRows.replaceChildren()
    announcementsStatus.textContent = error instanceof Error ? error.message : 'Announcements unavailable.'
    announcementsStatus.setAttribute('role', 'alert')
  })
  return root
}
