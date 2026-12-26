import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { button, createUiSurface, element } from '@/ui/dom'
import { scheduleState } from './cupScheduleSummary'

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

/** Keep the same editors mounted when switching between weeks and the full schedule. */
export function cupWeekPicker(grid: HTMLElement) {
  const nav = createUiSurface('nav', 'admin-category admin-week-picker')
  nav.setAttribute('aria-label', 'Cup start dates')
  const all = button('All weeks', 'admin-cup-all-weeks', () => select(undefined), 'tf-menu-action')
  const expanded = new Map<string, boolean>()
  let selected: number | 'all' | undefined
  let cards: HTMLDetailsElement[] = []
  let controls: HTMLButtonElement[] = []

  function select(week?: number) {
    selected = week ?? 'all'
    all.setAttribute('aria-pressed', String(week === undefined))
    grid.classList.toggle('admin-calendar-focus', week !== undefined)
    cards.forEach((card, index) => {
      const active = card.dataset.week === String(week)
      controls[index]?.setAttribute('aria-pressed', String(active))
      card.hidden = week !== undefined && !active
      if (active) card.open = true
    })
  }

  function reset() {
    if (cards.length) expanded.clear()
    for (const card of cards) expanded.set(String(card.dataset.week), card.open)
    cards = []
    controls = []
    nav.hidden = all.hidden = true
    nav.replaceChildren()
    grid.replaceChildren()
  }
  function render(calendar: AdminCupCalendar, slots: HTMLDetailsElement[]) {
    cards = slots
    for (const card of cards) card.open = expanded.get(String(card.dataset.week)) ?? card.open
    controls = calendar.slots.map(slot => {
      const { configuration } = slot
      const week = configuration.snapshot.week
      const start = dates.format((configuration.effectiveWindow ?? configuration.snapshot).startsAt)
      const state = scheduleState(slot, week === calendar.currentWeek)
      const control = button(start, 'admin-cup-week', () => select(week), 'tf-menu-action')
      control.setAttribute('aria-label', [start, cupDisplayTitle(configuration), state].join(' · '))
      if (week === calendar.currentWeek) control.setAttribute('aria-current', 'date')
      return control
    })
    grid.replaceChildren(...cards)
    nav.replaceChildren(...controls)
    nav.hidden = all.hidden = cards.length < 2
    const available = calendar.slots.some(slot => slot.configuration.snapshot.week === selected)
    if (selected === 'all') select()
    else select(available ? selected : calendar.currentWeek)
  }
  function reveal(week: number) {
    const card = cards.find(item => item.dataset.week === String(week))
    if (!card || grid.closest('[hidden]')) return
    select(week)
    card.querySelector('summary')?.focus({ preventScroll: true })
    card.scrollIntoView({ block: 'nearest' })
  }
  const header = element('div', 'admin-week-heading')
  const summary = element('h2', 'admin-calendar-overview')
  header.append(summary, all)
  reset()
  return { nav, header, summary, reset, render, reveal }
}
