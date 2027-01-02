import { adminIcon } from './adminIcons'
import './historyPanel.css'
import {
  ADMIN_ACTIONS, ADMIN_ACTION_CATEGORIES, ADMIN_ACTION_SEARCH_LIMIT, isAdminActionItem,
  type AdminActionItem, type AdminActionPage,
} from '@/domain/admin/actionHistory'
import { button, createUiSurface, element, selectWithOptions, statusText } from '@/ui/dom'
import { adminTime } from './adminTime'

type RequestHistory = (body?: Record<string, unknown>) => Promise<unknown>
type Trail = readonly (string | undefined)[]

function historyPage(value: unknown): AdminActionPage {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || !value.items.every(isAdminActionItem))
    throw new Error('Action history response is unavailable.')
  const cursor = 'cursor' in value && typeof value.cursor === 'string' ? value.cursor : undefined
  return { items: value.items, ...(cursor ? { cursor } : {}) }
}

function historyRow(item: AdminActionItem): HTMLElement {
  const [category, action, context] = ADMIN_ACTIONS[item.action]
  const icons = { Publication: 'announcements', Gift: 'shop', Configuration: 'history', Moderation: 'moderation' }
  const row = element('li', 'admin-history-row')
  const title = element('div', 'admin-history-label')
  title.append(element('strong', '', action), element('span', 'admin-muted', `${category} · ${context}`))
  row.append(adminIcon(icons[category]), title, adminTime(item.at))
  return row
}

function historyFilters(apply: (filter: Record<string, unknown>) => void): HTMLFormElement {
  const form = element('form')
  const fields = createUiSurface('fieldset', 'admin-history-filters')
  const category = selectWithOptions('admin-announcement-input', [['', 'All categories'], ...ADMIN_ACTION_CATEGORIES.map(value => [value, value] as const)])
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'
  search.maxLength = ADMIN_ACTION_SEARCH_LIMIT
  search.autocomplete = 'off'
  fields.append(filterField('Category', category), filterField('Search actions', search),
    button('Search', 'admin-history-search', () => form.requestSubmit(), 'tf-menu-action tf-menu-action--primary'))
  form.addEventListener('submit', event => {
    event.preventDefault()
    const value = search.value.trim()
    apply({ ...(category.value ? { category: category.value } : {}), ...(value ? { search: value } : {}) })
  })
  form.append(fields)
  return form
}

function filterField(title: string, input: HTMLElement): HTMLElement {
  const label = element('label', 'admin-announcement-field', title)
  label.append(input)
  return label
}

export function createHistoryPanel(request: RequestHistory, current: () => boolean): HTMLElement {
  const panel = createUiSurface('section', 'admin-list', 'dense')
  panel.setAttribute('aria-label', 'Action history')
  const message = statusText('admin-status')
  const rows = createUiSurface('ol', 'admin-history-rows', 'dense')
  const navigation = element('div', 'admin-actions')
  let revision = 0

  async function load(filter: Record<string, unknown>, trail: Trail): Promise<void> {
    if (!current()) return
    const ticket = ++revision
    const cursor = trail.at(-1)
    message.textContent = 'Loading action history…'
    navigation.replaceChildren()
    rows.replaceChildren()
    try {
      const page = historyPage(await request({ ...filter, ...(cursor ? { cursor } : {}) }))
      if (!current() || ticket !== revision) return
      rows.append(...page.items.map(historyRow))
      message.textContent = page.items.length ? `Page ${trail.length} · ${page.items.length} shown` : 'No actions match these filters.'
      if (trail.length > 1) navigation.append(button('Previous page', 'admin-history-prev',
        () => { void load(filter, trail.slice(0, -1)) }, 'tf-menu-action'))
      if (page.cursor) navigation.append(button('Next page', 'admin-history-next',
        () => { void load(filter, [...trail, page.cursor]) }, 'tf-menu-action'))
    } catch (error) {
      if (!current() || ticket !== revision) return
      message.textContent = error instanceof Error ? error.message : 'Action history is unavailable.'
      navigation.append(button('Retry', 'admin-history-retry', () => { void load(filter, trail) }, 'tf-menu-action'))
    }
  }

  panel.append(historyFilters(filter => { void load(filter, [undefined]) }),
    element('p', 'admin-muted', 'Owner actions · Last 90 days'), message, rows, navigation)
  void load({}, [undefined])
  return panel
}
