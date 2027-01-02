import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { decodeRewardGrant, decodeRewardGrantDetails, type RewardGrantDetails } from '@/domain/progression/rewardGrant'
import { button, createUiSurface, element, labelGroup, statusText } from '@/ui/dom'
import './rewardProvenancePanel.css'

type Request = (body: Record<string, unknown>) => Promise<unknown>

interface Page {
  readonly items: readonly RewardGrantDetails[]
  readonly nextCursor?: string
  readonly limited: boolean
}

function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function validCoverage(value: unknown): boolean {
  return record(value) &&
    value.nonPaint === 'recorded-provenance-and-claimed-gifts' &&
    value.paint === 'recorded-reward-transactions' &&
    value.historical === 'paint-and-claimed-cosmetic-gifts'
}

function validCursor(value: unknown): boolean {
  return value === undefined ||
    (typeof value === 'string' && value.length <= 8192 && /^[A-Za-z0-9_-]+$/.test(value))
}

function decodePage(raw: unknown, userId: string | undefined, seasonId: string | undefined, includeTest: boolean): Page {
  if (!record(raw) || !Array.isArray(raw.items) || raw.includeTest !== includeTest ||
      !validCoverage(raw.coverage) || !validCursor(raw.nextCursor))
    throw new Error('Invalid reward provenance response.')
  const items: RewardGrantDetails[] = []
  const ids = new Set<string>()
  for (const value of raw.items) {
    const grant = userId === undefined ? decodeRewardGrantDetails(value) : decodeOwnedGrant(value, userId)
    if (!grant || !matchesFilter(grant, seasonId, includeTest) || ids.has(grant.id))
      throw new Error('Invalid reward provenance receipt.')
    ids.add(grant.id)
    items.push(grant)
  }
  return { items, limited: raw.limited === true, ...(typeof raw.nextCursor === 'string' ? { nextCursor: raw.nextCursor } : {}) }
}

function matchesFilter(grant: RewardGrantDetails, seasonId: string | undefined, includeTest: boolean) {
  return (includeTest || !grant.isTest) && (seasonId === undefined || grant.seasonId === seasonId)
}

function provenanceRequest(userId: string | undefined, seasonId: string | undefined, includeTest: boolean, cursor: string | undefined) {
  return { includeTest, ...(userId === undefined ? {} : { userId }), ...(seasonId === undefined ? {} : { seasonId }),
    ...(cursor === undefined ? {} : { cursor }) }
}

function decodeOwnedGrant(raw: unknown, userId: string) {
  const grant = decodeRewardGrant(raw)
  return grant?.userId === userId ? grant : undefined
}

function grantRow(grant: RewardGrantDetails): HTMLElement {
  const row = element('li', 'admin-provenance-row')
  const date = new Date(grant.grantedAt)
  const time = element('time', 'admin-muted', Number.isFinite(date.getTime()) ? date.toLocaleString() : 'Time unavailable')
  if (Number.isFinite(date.getTime())) time.dateTime = date.toISOString()
  const heading = element('div', 'admin-provenance-heading')
  heading.append(element('strong', '', grant.sourceType.replaceAll('-', ' ')), time)
  row.append(heading, element('p', 'admin-muted', `Source · ${grant.sourceId}`))
  if (grant.seasonId) row.append(element('p', 'admin-muted', `Season · ${grant.seasonId}`))
  if (grant.isTest) row.append(element('p', 'admin-muted', `Test run · ${grant.testRunId}`))
  const items = element('ul', 'admin-provenance-items')
  for (const item of grant.items)
    items.append(element('li', '', `${item.kind} · ${item.rewardId} × ${item.quantity}`))
  row.append(items)
  return row
}

interface ProvenanceActions {
  toggle(): void
  select(season: boolean): void
  setTest(value: boolean): void
  load(): void
}

function createProvenanceView(actions: ProvenanceActions, inline: boolean) {
  const root = createUiSurface('section', 'admin-case admin-reward-provenance', inline ? 'dense' : 'glass')
  const body = element('div', 'admin-provenance-body')
  body.hidden = true
  const toggle = button('Reward provenance', 'admin-provenance-toggle', actions.toggle, 'tf-menu-action')
  toggle.setAttribute('aria-expanded', 'false')
  const filters = labelGroup(element('div', 'admin-actions'), 'Reward sources')
  const all = button('All sources', 'admin-provenance-all', () => actions.select(false), 'tf-menu-action')
  const winter = button(FORGE_PASS.title, 'admin-provenance-winter', () => actions.select(true), 'tf-menu-action')
  filters.append(all, winter)
  const test = element('input')
  test.type = 'checkbox'
  const testLabel = element('label', 'admin-provenance-test')
  testLabel.append(test, element('span', '', 'Include test grants'))
  test.addEventListener('change', () => actions.setTest(test.checked))
  const status = statusText('admin-muted')
  const list = element('ul', 'admin-provenance-list')
  const more = button('Load more', 'admin-provenance-more', actions.load, 'tf-menu-action')
  more.hidden = true
  body.append(filters, testLabel, element('p', 'admin-muted',
    'Coverage includes recorded provenance, recorded reward paint transactions and claimed cosmetic gifts. Earlier unrecorded rewards are unavailable. Results are not necessarily chronological.'),
    status, list, more)
  if (!inline) root.append(toggle)
  root.append(body)
  return { root, body, toggle, all, winter, status, list, more }
}

function needsReload(page: Page, previous: string | undefined, ids: ReadonlySet<string>): boolean {
  return (!!page.nextCursor && page.nextCursor === previous) || page.items.some(item => ids.has(item.id))
}

function grantCount(count: number, limited: boolean) {
  const message = count ? `${count} recorded grants shown.` : 'No matching recorded grants.'
  return limited ? `${message} Additional grants exist outside this view.` : message
}

/** Read-only, lazy player history. A new filter or close invalidates in-flight responses. */
export function createRewardProvenancePanel(request: Request, userId: string | undefined, isCurrent: () => boolean, inline = false) {
  let open = false
  let season = false
  let includeTest = false
  let generation = 0
  let busy = false
  let cursor: string | undefined
  let changed = false
  const ids = new Set<string>()

  const view: ReturnType<typeof createProvenanceView> = createProvenanceView({
    toggle: () => setOpen(!open),
    select: next => { if (season !== next) { season = next; reset() } },
    setTest: value => { includeTest = value; reset() },
    load: () => { if (changed) reset(); else void load() },
  }, inline)
  const { all, winter, status, list, more } = view

  function setOpen(value: boolean) {
    open = value
    view.toggle.setAttribute('aria-expanded', String(open))
    view.body.hidden = !open
    reset()
  }


  function reset() {
    generation++
    busy = false
    cursor = undefined
    changed = false
    ids.clear()
    list.replaceChildren()
    status.textContent = ''
    more.hidden = true
    all.setAttribute('aria-pressed', String(!season))
    winter.setAttribute('aria-pressed', String(season))
    if (open && isCurrent()) void load()
  }

  async function load() {
    if (!open || busy || !isCurrent()) return
    const token = ++generation
    const seasonId = season ? FORGE_PASS.id : undefined
    const previous = cursor
    busy = true
    more.disabled = true
    status.textContent = 'Loading reward provenance…'
    try {
      const raw = await request(provenanceRequest(userId, seasonId, includeTest, previous))
      if (token !== generation || !isCurrent()) return
      showPage(decodePage(raw, userId, seasonId, includeTest), previous)
    } catch (error) {
      if (token !== generation || !isCurrent()) return
      status.textContent = error instanceof Error ? error.message : 'Reward provenance unavailable.'
      more.textContent = 'Retry'
      more.hidden = false
    } finally {
      if (token === generation) { busy = false; more.disabled = false }
    }
  }

  function showPage(page: Page, previous: string | undefined) {
    if (needsReload(page, previous, ids)) {
      changed = true
      status.textContent = 'Reward history changed during review. Reload from the first page.'
      more.textContent = 'Reload history'
      more.hidden = false
      return
    }
    for (const item of page.items) {
      ids.add(item.id)
      list.append(grantRow(item))
    }
    cursor = page.nextCursor
    status.textContent = grantCount(ids.size, page.limited)
    more.textContent = 'Load more'
    more.hidden = !cursor
  }

  reset()
  return Object.assign(view.root, { setOpen })
}
