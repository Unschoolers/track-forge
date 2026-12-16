import { button, element } from '@/ui/dom'

const MAX_DEPTH = 4
const PAGE_SIZE = 100

// The browser receives an owner-only projection, not a public account record.
// Never expand internal authorization or credential fields from legacy responses.
function privateField(key: string): boolean {
  return /^(active|authorization|credentials?|token|accessToken|refreshToken|session|sessionId|userId|accountId|_etag|secret|password|privateKey|replay|content)$/i.test(key)
}

export function appendStructuredValue(parent: HTMLElement, value: unknown, depth: number): void {
  if (depth >= MAX_DEPTH && value !== null && typeof value === 'object') {
    const expand = button('Show nested details', 'admin-player-expand-nested', () => {
      parent.replaceChildren()
      appendStructuredValue(parent, value, 0)
    }, 'tf-menu-action')
    expand.setAttribute('aria-label', 'Show additional nested player details')
    parent.append(expand)
    return
  }
  if (Array.isArray(value)) {
    const list = element('ul', 'admin-player-list')
    parent.append(list)
    appendProgressivePage(parent, list, value, 'entries', item => {
      const row = element('li')
      appendStructuredValue(row, item, depth + 1)
      return [row]
    })
    if (!value.length) list.append(element('li', 'admin-muted', 'None'))
    return
  }
  if (value && typeof value === 'object') {
    const fields = Object.entries(value as Record<string, unknown>)
    const entries = fields.filter(([key]) => !privateField(key))
    if (!entries.length) {
      parent.append(element('p', 'admin-muted', fields.length ? 'Private fields omitted' : 'None'))
      return
    }
    const list = element('dl', 'admin-player-fields')
    parent.append(list)
    appendProgressivePage(parent, list, entries, 'fields', ([key, child]) => {
      const term = element('dt', '', key)
      const item = element('dd')
      appendStructuredValue(item, child, depth + 1)
      return [term, item]
    })
    return
  }
  parent.append(element('span', '', typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean' ? String(value) : 'Not recorded'))
}

function appendProgressivePage<T>(
  parent: HTMLElement,
  list: HTMLElement,
  values: readonly T[],
  label: 'entries' | 'fields',
  render: (value: T) => HTMLElement[],
): void {
  let shown = 0
  let continuation: HTMLButtonElement | undefined
  const showNextPage = () => {
    const end = Math.min(shown + PAGE_SIZE, values.length)
    for (const value of values.slice(shown, end)) list.append(...render(value))
    shown = end
    continuation?.remove()
    continuation = undefined
    if (shown < values.length) {
      const next = button(`Show next ${label} (${values.length - shown} remaining)`, `admin-player-more-${label}`, showNextPage, 'tf-menu-action')
      next.setAttribute('aria-label', `Show next ${label}, ${values.length - shown} remaining`)
      continuation = next
      parent.append(next)
    }
  }
  showNextPage()
}
