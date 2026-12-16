import { button, createUiSurface, element } from '@/ui/dom'
import { decodeRaceDetail, decodeRaceList, type RaceList, type RaceLookup, type RaceRequest } from './raceEvidence'
import { raceDate, raceDetail } from './raceDetail'
import { raceSearch } from './raceSearch'
import './raceInspector.css'

function receiptList(data: RaceList, inspect: (id: string) => void, next: () => void) {
  const root = element('div', 'admin-list')
  root.append(element('h2', '', data.displayName),
    element('p', 'admin-muted', `${data.matchingCount} matching · ${data.retainedCount} retained · last ${data.retentionLimit} receipts only. Older history may be unavailable.`))
  if (data.authorization) root.append(element('p', 'admin-muted',
    `Current authorization: ${data.authorization.status === 'authorization-expired' ? 'expired' : 'active'} · ${raceDate(data.authorization.issuedAt)} · no confirmed finish shown.`))
  if (!data.receipts.length) root.append(element('p', '', 'No matching retained receipts. Missing evidence does not imply zero rewards.'))
  for (const item of data.receipts) {
    const row = createUiSurface('article', 'admin-case admin-race-row', 'dense')
    row.append(element('strong', '', [item.car, item.mode, item.difficulty].filter(Boolean).join(' · ') || 'Legacy receipt'),
      element('p', 'admin-muted', raceDate(item.at)), element('p', '', `${item.xp} XP · ${item.newStars} stars`),
      element('p', 'admin-race-id', item.raceId),
      button('Inspect receipt', 'admin-race-inspect', () => inspect(item.raceId), 'tf-menu-action'))
    root.append(row)
  }
  if (data.nextCursor) root.append(button('Next page', 'admin-race-next', next, 'tf-menu-action'))
  return root
}

export function createRaceInspector(request: RaceRequest, isCurrent: () => boolean, initial?: RaceLookup): HTMLElement {
  const root = element('div', 'admin-list')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const content = element('div', 'admin-list')
  const search = raceSearch(initial, () => { void load() })
  root.append(search.root, status, content)
  let busy = false
  const current = () => isCurrent() && root.isConnected
  async function perform<T>(operation: () => Promise<T>, render: (result: T) => void): Promise<void> {
    if (busy || !current()) return
    busy = true
    search.disable(true)
    status.textContent = 'Loading race evidence…'
    for (const control of content.querySelectorAll('button')) control.disabled = true
    try {
      const result = await operation()
      if (!current()) return
      render(result)
      status.textContent = ''
    } catch (error) {
      if (current()) status.textContent = error instanceof Error ? error.message : 'Race evidence unavailable.'
    } finally {
      busy = false
      search.disable(false)
      for (const control of content.querySelectorAll('button')) control.disabled = false
    }
  }
  function showDetail(lookup: Record<string, unknown>, id: string, back?: HTMLElement) {
    return perform(async () => decodeRaceDetail(await request('detail', { ...lookup, raceId: id }), id), result => {
      content.replaceChildren(raceDetail(result))
      if (back) content.prepend(button('Back to receipts', 'admin-race-back', () => content.replaceChildren(back), 'tf-menu-action'))
      content.querySelector('button')?.focus()
    })
  }
  function showList(query: Record<string, unknown>, lookup: Record<string, unknown>, cursor?: string) {
    return perform(async () => decodeRaceList(await request('list', { ...query, ...(cursor ? { cursor } : {}) })), data => {
      const list = receiptList(data, id => { void showDetail(lookup, id, list) }, () => {
        if (data.nextCursor) void showList(query, lookup, data.nextCursor)
      })
      if (cursor) list.prepend(button('First page', 'admin-race-first', () => { void showList(query, lookup) }, 'tf-menu-action'))
      content.replaceChildren(list)
    })
  }
  async function load(): Promise<void> {
    if (busy || !current()) return
    const { lookup, id, filters } = search.query()
    content.replaceChildren()
    if (!lookup.value) { status.textContent = 'Enter a player name or account ID.'; return }
    if (id) await showDetail(lookup, id)
    else await showList({ ...lookup, ...filters }, lookup)
  }
  if (initial) queueMicrotask(() => { void load() })
  return root
}
