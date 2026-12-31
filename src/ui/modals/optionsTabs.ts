import { button, createUiSurface, element } from '@/ui/dom'
import type { ModalFrame } from './modalFrame'
import type { OptionsTab, OptionsNavigation } from './optionsContracts'

let selectedOptionsTab: OptionsTab = 'race'

const optionsTabPaths: Record<OptionsTab | 'keyboard', string> = {
  keyboard: 'M4 5h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Z M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M8 15h8',
  profile: 'M20 21a8 8 0 0 0-16 0 M12 13a4 4 0 1 0 0-8 4 4 0 0 0 0 8',
  race: 'M5 21V4 M5 5c6-3 9 3 15 0v10c-6 3-9-3-15 0',
  audio: 'M11 5 6 9H3v6h3l5 4V5z M15 9a4 4 0 0 1 0 6 M18 6a8 8 0 0 1 0 12',
  controls: 'M7 8h10a5 5 0 0 1 4.8 3.6l1 4a3 3 0 0 1-4.8 3l-3-2H9l-3 2a3 3 0 0 1-4.8-3l1-4A5 5 0 0 1 7 8z M8 11v5 M5.5 13.5h5 M16 12h.01 M19 14h.01',
  display: 'M3 4h18v13H3z M8 21h8 M12 17v4',
  updates: 'M12 3v12 m-5-5 5 5 5-5 M4 19h16',
}

export function optionsTabIcon(tab: OptionsTab | 'keyboard'): SVGSVGElement {
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
  svg.classList.add('options-tab-icon')
  svg.setAttribute('viewBox', '0 0 24 24')
  svg.setAttribute('fill', 'none')
  svg.setAttribute('stroke', 'currentColor')
  svg.setAttribute('stroke-width', '1.9')
  svg.setAttribute('stroke-linecap', 'round')
  svg.setAttribute('stroke-linejoin', 'round')
  svg.setAttribute('aria-hidden', 'true')
  svg.setAttribute('focusable', 'false')
  const path = document.createElementNS('http://www.w3.org/2000/svg', 'path')
  path.setAttribute('d', optionsTabPaths[tab])
  svg.append(path)
  return svg
}

export function captureOptionsTab(frame: ModalFrame, tabSections: Map<OptionsTab, HTMLElement>, tab: OptionsTab, render: () => boolean | undefined): void {
  const from = frame.body.children.length
  if (render() === false) return
  const section = createUiSurface('section', 'options-tab-panel', 'dense')
  section.dataset.optionsTab = tab
  section.append(...Array.from(frame.body.children).slice(from))
  tabSections.set(tab, section)
}

export function mountOptionsTabs(frame: ModalFrame, tabSections: Map<OptionsTab, HTMLElement>, initialTab: OptionsNavigation['initialTab'], onSelect: (tab: OptionsTab) => void): void {
  const tabs = element('nav', 'choice-row options-tab-list')
  tabs.setAttribute('role', 'tablist')
  tabs.setAttribute('aria-label', 'Options categories')
  const available = Array.from(tabSections.keys())
  tabs.style.setProperty('--options-tab-count', String(available.length))
  if (!available.includes(selectedOptionsTab)) selectedOptionsTab = available[0] ?? 'audio'
  const buttons = new Map<OptionsTab, HTMLButtonElement>()
  const tabScroll = new Map<OptionsTab, number>()
  const selectTab = (tab: OptionsTab) => {
    onSelect(tab)
    if (tabSections.has(selectedOptionsTab)) tabScroll.set(selectedOptionsTab, frame.body.scrollTop)
    selectedOptionsTab = tab
    for (const [key, panel] of tabSections) {
      const active = key === tab
      panel.hidden = !active
      panel.style.display = active ? '' : 'none'
      buttons.get(key)?.setAttribute('aria-selected', String(active))
      buttons.get(key)?.classList.toggle('active', active)
    }
    frame.body.scrollTop = tabScroll.get(tab) ?? 0
  }
  for (const tab of available) {
    const choice = button('', `options-tab-${tab}`, () => selectTab(tab), 'setup-choice')
    choice.append(optionsTabIcon(tab), element('span', 'options-tab-label', `${tab.charAt(0).toUpperCase()}${tab.slice(1)}`))
    choice.setAttribute('aria-label', tab === 'display' ? 'Display and feedback' : tab)
    choice.setAttribute('role', 'tab')
    choice.setAttribute('aria-controls', `options-panel-${tab}`)
    choice.id = `options-tab-${tab}`
    const panel = tabSections.get(tab)
    if (!panel) throw new Error(`Missing Options tab panel: ${tab}`)
    panel.id = `options-panel-${tab}`
    panel.setAttribute('role', 'tabpanel')
    panel.setAttribute('aria-labelledby', choice.id)
    buttons.set(tab, choice)
    tabs.append(choice)
  }
  tabs.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowRight' && event.key !== 'ArrowLeft') return
    const focused = available.find(key => buttons.get(key) === event.target)
    const index = available.indexOf(focused ?? selectedOptionsTab)
    const next = available[(index + (event.key === 'ArrowRight' ? 1 : -1) + available.length) % available.length]
    if (!next) return
    selectTab(next)
    buttons.get(next)?.focus()
    event.preventDefault()
  })
  frame.body.before(tabs)
  for (const panel of tabSections.values()) frame.body.append(panel)
  selectTab(initialTab && available.includes(initialTab) ? initialTab : selectedOptionsTab)
}
