import type { PublicTrackFilters } from '@/application/progression/cloudProgress'
import { isTrackTag, MAX_TRACK_TAGS, TRACK_TAGS } from '@/domain/track/trackDiscovery'
import { element } from '@/ui/dom'
import { iconAction } from '@/ui/components/trackActionButton'
import { createMenuAction } from '@/ui/menu/menuControls'

export function normalizeMarketSearch(value: string): string {
  const trimmed = value.trim()
  return /^[#]?[0-9a-z]{5}$/i.test(trimmed) ? trimmed.replace(/^#/, '').toUpperCase() : trimmed
}

export function createMarketSearch(onSearch: (query: string) => void, isBusy: () => boolean) {
  const search = element('input', 'track-library-search')
  search.type = 'search'
  search.id = 'market-search'
  search.dataset.action = 'market-search-input'
  search.placeholder = 'Search name, creator, or code'
  search.setAttribute('aria-label', 'Search public tracks')
  search.maxLength = 128
  search.hidden = true
  const apply = () => onSearch(normalizeMarketSearch(search.value))
  const toggle = iconAction('Search tracks', 'search', 'market-search-toggle', () => {
    if (isBusy()) return
    search.hidden = !search.hidden
    updateToggle()
    if (!search.hidden) search.focus()
    else {
      search.value = ''
      apply()
      toggle.focus()
    }
  }, 'track-library-search-toggle')
  const submit = createMenuAction('Search', 'market-search-submit', apply)
  submit.classList.add('market-search-submit')
  const row = element('div', 'market-search-row')
  row.append(search, submit)
  const updateToggle = () => {
    const label = search.hidden ? 'Search tracks' : 'Close search'
    toggle.setAttribute('aria-expanded', String(!search.hidden))
    row.hidden = search.hidden
    toggle.setAttribute('aria-label', label)
    toggle.title = label
  }
  toggle.setAttribute('aria-controls', search.id)
  search.addEventListener('keydown', event => {
    if (event.key === 'Enter') {
      event.preventDefault()
      apply()
    } else if (event.key === 'Escape') {
      event.preventDefault()
      event.stopPropagation()
      toggle.click()
    }
  })
  search.addEventListener('search', apply)
  search.addEventListener('change', apply)
  updateToggle()
  return {
    toggle, row,
    update(busy: boolean) {
      search.disabled = toggle.disabled = submit.disabled = busy
      row.hidden = search.hidden
    },
  }
}

function createFilterSelect(action: string, label: string, options: readonly (readonly [string, string])[]) {
  const select = element('select', 'market-filter')
  select.dataset.action = action
  select.setAttribute('aria-label', label)
  for (const [value, label] of options) {
    const option = element('option', '', label)
    option.value = value
    select.append(option)
  }
  return select
}

function createTagFilter(isBusy: () => boolean, onChange: () => void) {
  const root = element('details', 'market-tag-filter')
  const summary = element('summary', '', 'Any tag')
  const options = element('div', 'market-tag-options')
  const selected = new Set<string>()
  for (const tag of TRACK_TAGS) {
    const label = element('label', 'market-tag-option')
    const checkbox = element('input')
    checkbox.type = 'checkbox'
    checkbox.value = tag.id
    checkbox.dataset.action = `market-filter-tag-${tag.id}`
    label.append(checkbox, element('span', '', tag.label))
    options.append(label)
  }
  root.append(summary, options)
  const update = (busy: boolean) => {
    summary.textContent = selected.size ? `Tags · ${selected.size}` : 'Any tag'
    options.querySelectorAll<HTMLInputElement>('input').forEach(input => {
      input.disabled = busy || (!input.checked && selected.size >= MAX_TRACK_TAGS)
    })
  }
  options.addEventListener('change', event => {
    const checkbox = event.target
    if (!(checkbox instanceof HTMLInputElement)) return
    if (checkbox.checked && selected.size >= MAX_TRACK_TAGS) { checkbox.checked = false; return }
    if (!isTrackTag(checkbox.value)) return
    checkbox.checked ? selected.add(checkbox.value) : selected.delete(checkbox.value)
    update(isBusy())
    onChange()
  })
  return { root, update, values: () => [...selected].filter(isTrackTag) }
}

export function createMarketFilters(onChange: (filters: PublicTrackFilters) => void, isBusy: () => boolean) {
  const root = element('div', 'market-filters')
  root.id = 'market-filters'
  root.hidden = true
  const toggle = iconAction('Filters', 'filter', 'market-filter-toggle', () => {
    if (isBusy()) return
    root.hidden = !root.hidden
    toggle.setAttribute('aria-expanded', String(!root.hidden))
  }, 'track-library-search-toggle market-filter-toggle')
  toggle.setAttribute('aria-controls', root.id)
  toggle.setAttribute('aria-expanded', 'false')
  const discipline = createFilterSelect('market-filter-kind', 'Race type',
    [['all', 'All tracks'], ['race', 'Races'], ['drift', 'Drift']])
  const environment = createFilterSelect('market-filter-environment', 'Filter by environment',
    [['', 'All environments'], ['grass', 'Grass'], ['cityscape', 'Cityscape'], ['desert', 'Desert'], ['kids-room', 'Kids’ Room']])
  const durationFilter = createFilterSelect('market-filter-duration', 'Filter by creator ghost time',
    [['', 'Any ghost time'], ['short', 'Short · under 60 sec'], ['medium', 'Medium · 60–180 sec'], ['long', 'Long · over 180 sec']])
  const apply = () => {
    const duration = durationFilter.value
    const tags = tagFilter.values()
    const kind = discipline.value
    onChange({
      ...(kind === 'drift' || kind === 'race' ? { kind } : {}),
      ...(environment.value ? { environment: environment.value } : {}),
      ...(duration === 'short' || duration === 'medium' || duration === 'long' ? { duration } : {}),
      ...(tags.length ? { tag: tags } : {}),
    })
  }
  const tagFilter = createTagFilter(isBusy, apply)
  discipline.addEventListener('change', () => {
    if (discipline.value === 'drift') durationFilter.value = ''
    apply()
  })
  environment.addEventListener('change', apply)
  durationFilter.addEventListener('change', apply)
  root.append(discipline, environment, durationFilter, tagFilter.root)
  return {
    root, toggle,
    update(busy: boolean, active: boolean) {
      toggle.disabled = discipline.disabled = environment.disabled = busy
      durationFilter.disabled = busy || discipline.value === 'drift'
      toggle.classList.toggle('active', active)
      toggle.setAttribute('aria-label', active ? 'Filters active' : 'Filters')
      tagFilter.update(busy)
    },
  }
}
