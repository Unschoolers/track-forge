import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { decodeRaceDetail, decodeRaceList, raceBinding, type RaceList, type RaceLookup, type RaceRequest } from './raceEvidence'
import { raceDate, raceDetail } from './raceDetail'
import { raceSearch } from './raceSearch'
import { playerRecord } from '../playerData'
import { receiptRow } from './racePresentation'
import { decodeVerifiedRaces, verifiedRaces, type VerifiedSource } from './verifiedRaces'
import './raceInspector.css'

function receiptList(data: RaceList, inspect: (id: string) => void, next: () => void) {
  const root = createUiSurface('div', 'admin-list admin-receipts', 'dense')
  root.append(element('h2', '', data.displayName),
    element('p', 'admin-muted', `${data.matchingCount} matching · ${data.retainedCount} retained · last ${data.retentionLimit} receipts only. Older history may be unavailable.`))
  if (data.authorization) root.append(element('p', 'admin-muted',
    `Current authorization: ${data.authorization.status === 'authorization-expired' ? 'expired' : 'active'} · ${raceDate(data.authorization.issuedAt)} · no confirmed finish shown.`))
  if (!data.receipts.length) root.append(element('p', '', 'No matching retained receipts. Missing evidence does not imply zero rewards.'))
  for (const item of data.receipts) root.append(receiptRow(item, raceDate(item.at), inspect))
  if (data.nextCursor) root.append(button('Next page', 'admin-race-next', next, 'tf-menu-action'))
  return root
}

interface RaceEvidenceControls {
  status: HTMLElement
  content: HTMLElement
  change: HTMLButtonElement
  search: ReturnType<typeof raceSearch>
  showResults: (value: boolean) => void
}

function raceEvidenceRunner(current: () => boolean, { status, content, change, search, showResults }: RaceEvidenceControls) {
  let busy = false
  async function perform<T>(operation: () => Promise<T>, render: (result: T) => void): Promise<void> {
    if (busy || !current()) return
    busy = true
    change.disabled = true
    search.disable(true)
    status.textContent = 'Loading race evidence…'
    const previousControls = Array.from(content.querySelectorAll('button')).filter(control => !control.disabled)
    for (const control of previousControls) control.disabled = true
    try {
      const result = await operation()
      if (!current()) return
      render(result)
      showResults(true)
      status.textContent = ''
    } catch (error) {
      if (current()) status.textContent = error instanceof Error ? error.message : 'Race evidence unavailable.'
    } finally {
      if (!current()) status.textContent = ''
      busy = false
      change.disabled = false
      search.disable(false)
      for (const control of previousControls) control.disabled = false
    }
  }
  return { perform, get busy() { return busy } }
}

export function createRaceInspector(request: RaceRequest, isCurrent: () => boolean, initial?: RaceLookup): HTMLElement {
  const root = element('div', 'admin-list')
  const status = statusText('admin-status')
  const content = element('div', 'admin-list')
  const search = raceSearch(initial, () => { void load() })
  const change = button('Change search', 'admin-race-change', () => {
    showResults(!search.root.hidden)
    status.textContent = ''
  }, 'tf-menu-action')
  change.hidden = true
  root.append(change, search.root, status, content)
  function showResults(results: boolean) {
    search.root.hidden = results
    content.hidden = !results
    change.hidden = !content.childElementCount
    change.textContent = results ? 'Change search' : 'Back to results'
  }
  const current = () => isCurrent() && root.isConnected
  const runner = raceEvidenceRunner(current, { status, content, change, search, showResults })
  function showDetail(lookup: RaceLookup, id: string, back?: HTMLElement) {
    const opener = document.activeElement
    return runner.perform(async () => {
      const raw = await request('detail', { ...lookup, raceId: id })
      return { result: decodeRaceDetail(raw, id), binding: raceBinding(playerRecord(raw)?.binding) }
    }, ({ result, binding }) => {
      search.bind(lookup, binding)
      content.replaceChildren(raceDetail(result))
      if (back) content.prepend(button('Back to receipts', 'admin-race-back', () => restoreList(back, opener), 'tf-menu-action'))
      content.querySelector('button')?.focus()
    })
  }
  function restoreList(back: HTMLElement, opener: Element | null): void {
    content.replaceChildren(back)
    if (opener instanceof HTMLElement && back.contains(opener)) opener.focus()
    else back.querySelector('button')?.focus()
  }
  function showList(lookup: RaceLookup, filters: Record<string, unknown>, cursor?: string) {
    return runner.perform(async () => decodeRaceList(await request('list', { ...lookup, ...filters, ...(cursor ? { cursor } : {}) })), data => {
      const bound = { ...lookup, ...(data.binding ? { binding: data.binding } : {}) }
      search.bind(bound, data.binding)
      const list = receiptList(data, id => { void showDetail(bound, id, list) }, () => {
        if (data.nextCursor) void showList(bound, filters, data.nextCursor)
      })
      if (cursor) list.prepend(button('First page', 'admin-race-first', () => { void showList(bound, filters) }, 'tf-menu-action'))
      content.replaceChildren(list)
    })
  }
  function showVerified(lookup: RaceLookup, source: VerifiedSource) {
    return runner.perform(async () => decodeVerifiedRaces(await request('list', { ...lookup, source }), source), data => {
      search.bind(lookup, data.binding)
      content.replaceChildren(verifiedRaces(data))
    })
  }
  async function load(): Promise<void> {
    if (runner.busy || !current()) return
    const { lookup, id, filters, source } = search.query()
    if (!lookup.value) { status.textContent = 'Enter a player name or account ID.'; return }
    if (source) await showVerified(lookup, source)
    else if (id) await showDetail(lookup, id)
    else await showList(lookup, filters)
  }
  if (initial) queueMicrotask(() => { void load() })
  return root
}
