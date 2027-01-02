import { seasonDraftRecovery } from './recovery'
import { adminDialogs } from '../adminDialog'
import { canScheduleSeason } from '@/domain/race/cupCalendarAdjustment'
import { winterSeason, type SeasonCommand, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { createUiSurface, element, statusText } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { FramingClient } from './cardFraming'
import { createSeasonEditor } from './editor'
import { createSeasonLineup } from './lineup'
import { seasonState, withWindows, type SeasonLibrary } from './library'
import { createMusicEditor } from './musicEditor'
import { createPromoEditor } from './promoEditor'
import './author.css'

const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', year: 'numeric' })
const themes = ['winter', 'blue', 'red', 'green', 'yellow'] as const

function field(title: string, control: HTMLInputElement | HTMLSelectElement) {
  const label = element('label')
  control.setAttribute('aria-label', title)
  label.append(element('span', '', title), control)
  return label
}

function calendarFields(library: SeasonLibrary, change: (value: SeasonDefinition) => void) {
  const season = library.current.definition
  const start = element('select')
  const length = element('select')
  start.append(new Option('Select first Cup', ''))
  for (const window of library.windows) {
    const option = new Option(date.format(window.startsAt), String(window.week))
    option.disabled = window.startsAt <= Date.now()
    start.append(option)
  }
  start.value = String(season.weeks[0] ?? '')
  const offset = library.windows.findIndex(item => item.week === Number(start.value))
  const max = offset < 0 ? 12 : Math.min(12, library.windows.length - offset)
  for (let i = 1; i <= max; i++) length.append(new Option(`${i} ${i === 1 ? 'Cup' : 'Cups'}`, String(i)))
  length.value = String(Math.min(max, season.weeks.length || 4))
  function update() {
    const index = library.windows.findIndex(item => item.week === Number(start.value))
    const windows = index < 0 ? [] : library.windows.slice(index, index + Number(length.value))
    change(withWindows(library.current.definition, windows))
  }
  start.addEventListener('change', update)
  length.addEventListener('change', update)
  return [field('First Cup · local', start), field('Duration', length)]
}

function draftForm(library: SeasonLibrary, change: (value: SeasonDefinition) => void, input: (value: string) => void) {
  const form = createUiSurface('div', 'season-fields', 'dense')
  const season = library.current.definition
  const title = element('input')
  title.maxLength = 80
  title.placeholder = 'Name this season'
  title.value = season.title
  title.addEventListener('input', () => input(title.value))
  const theme = element('select')
  for (const id of themes) theme.append(new Option(id === 'winter' ? 'Winter' : `${id.charAt(0).toUpperCase()}${id.slice(1)} racer`, id))
  theme.value = season.theme
  theme.addEventListener('change', () => {
    const value = themes.find(id => id === theme.value)
    if (value) change({ ...library.current.definition, theme: value })
  })
  const advanced = element('input')
  advanced.type = 'checkbox'
  advanced.checked = season.advanced
  advanced.addEventListener('change', () => change({ ...library.current.definition, advanced: advanced.checked }))
  form.append(field('Season title', title), ...calendarFields(library, change), field('Banner', theme), field('Free Advanced track', advanced))
  if (season.endsAt > season.startsAt) {
    const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
    form.append(element('p', 'season-hint', `${dates.formatRange(season.startsAt, season.endsAt)} (local)`))
  }
  return form
}

function confirmChange(action: SeasonCommand['action'], library: SeasonLibrary) {
  if (action === 'save') return true
  const { definition, state } = library.current
  const name = definition.title || 'Untitled season'
  if (action === 'cancel') return adminDialogs.confirm(state === 'draft' ? `Discard the saved draft “${name}”?` : `Cancel “${name}” before it starts?`, state === 'draft' ? 'Discard draft' : 'Cancel season')
  const dates = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  return adminDialogs.confirm(`Publish “${name}” for ${definition.weeks.length} Cups?\n${dates.formatRange(definition.startsAt, definition.endsAt)} (local).\nRewards lock on publication. You can cancel until five minutes before it starts.`, 'Publish season')
}

function publicationControls(library: SeasonLibrary, write: (action: SeasonCommand['action']) => void) {
  const area = createUiSurface('div', 'season-publish', 'dense')
  const list = element('ul', 'season-checks')
  const save = createMenuAction('Save draft', 'season-save', () => write('save'), 'primary')
  const publish = createMenuAction('Publish season', 'season-publish', () => write('publish'))
  const state = seasonState(library.current)
  function refresh() {
    const issues = library.issues()
    list.replaceChildren(...issues.map(issue => element('li', '', issue)))
    if (!issues.length) list.append(element('li', 'season-ready', library.dirty ? 'Save to enable publishing.' : 'Ready to publish.'))
    save.disabled = !library.dirty
    publish.disabled = library.dirty || !library.current.definition.revision || issues.length > 0
  }
  if (state === 'Draft') {
    refresh()
    area.append(save, publish, list)
  }
  if (library.current.definition.id !== winterSeason.id && (state === 'Scheduled' || (state === 'Draft' && library.current.definition.revision))) {
    const text = state === 'Draft' ? 'Discard saved draft' : 'Cancel scheduled season'
    if (state === 'Scheduled' && !canScheduleSeason(library.current.definition, Date.now()))
      area.append(element('p', 'season-hint', 'This season starts in under five minutes. Cancellation is closed.'))
    else area.append(createMenuAction(text, 'season-cancel', () => write('cancel')))
  }
  return { area, refresh }
}

function mediaEditors(library: SeasonLibrary, client: FramingClient, changed: () => void) {
  const state = seasonState(library.current)
  if (!library.loaded || state === 'Ended' || state === 'Cancelled') return []
  if (state === 'Draft' && !library.current.definition.revision)
    return [element('p', 'season-hint', 'Save the draft to choose home music and promotional artwork.')]
  return [createMusicEditor(library, changed), createPromoEditor(library, changed, client.listBackgrounds)]
}

function renderDraftForm(library: SeasonLibrary, change: (definition: SeasonDefinition) => void, input: (title: string) => void,
  lineup: ReturnType<typeof createSeasonLineup>, publication: ReturnType<typeof publicationControls>) {
  lineup.refresh()
  return [draftForm(library, change, input), lineup.welcome, publication.area, lineup.details]
}

async function writeSeasonDraft(action: SeasonCommand['action'], library: SeasonLibrary, controls: HTMLFieldSetElement,
  status: HTMLElement, events: { saved: () => void; changed: () => void }) {
  if (action !== 'save' && !await confirmChange(action, library)) return
  controls.disabled = true
  status.textContent = 'Saving…'
  const saved = library.write(action)
  events.changed()
  try {
    await saved
    events.saved()
    status.textContent = { save: 'Private draft saved.', publish: 'Season scheduled.', cancel: 'Season cancelled.' }[action]
  } catch (error) {
    status.textContent = error instanceof Error ? error.message : 'Season change failed.'
  } finally {
    controls.disabled = false
    events.changed()
  }
}

export function createSeasonAuthor(library: SeasonLibrary, client: FramingClient, changed: () => void) {
  const root = createUiSurface('section', 'season-author', 'dense')
  const actions = element('div', 'season-create')
  const body = element('div', 'season-author-body')
  const status = statusText('season-hint')
  const artwork = createSeasonEditor(client)
  const lineup = createSeasonLineup(client.read, () => library.current.definition, update, client.listBackgrounds)
  const controls = element('fieldset')
  const recovery = seasonDraftRecovery(library, () => {
    changed()
    render()
    body.querySelector<HTMLInputElement>('[aria-label="Season title"]')?.focus({ preventScroll: true })
  })
  controls.append(recovery.notice, actions, status, body)
  root.append(controls)
  function update(definition: SeasonDefinition) {
    const focused = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.action : undefined
    library.update(definition)
    recovery.save()
    changed()
    render()
    if (focused) root.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus({ preventScroll: true })
  }
  async function create(copy: boolean) {
    if (library.dirty) {
      if (!await adminDialogs.confirm('Discard unsaved changes?', 'Discard changes')) return
      recovery.clear()
    }
    library.create(copy)
    recovery.save()
    changed()
    render()
    body.querySelector('input')?.focus({ preventScroll: true })
  }
  function stopPreview() {
    const audio = body.querySelector('audio')
    if (audio && !audio.paused) audio.pause()
  }
  function mediaChanged() {
    controls.disabled = library.busy
    changed()
  }
  function render() {
    if (library.busy) return
    recovery.offer()
    stopPreview()
    status.textContent = ''
    const record = library.current
    const publication = publicationControls(library, action => { void writeSeasonDraft(action, library, controls, status, {
      changed, saved: () => { recovery.clear(); render() },
    }) })
    actions.replaceChildren(createMenuAction('New season', 'season-new', () => { void create(false) }, 'primary'),
      createMenuAction('Duplicate', 'season-duplicate', () => { void create(true) }))
    for (const button of actions.querySelectorAll('button')) button.disabled = !library.loaded
    body.replaceChildren(...mediaEditors(library, client, mediaChanged))
    actions.hidden = record.state === 'draft'
    if (record.state === 'draft') {
      body.append(...renderDraftForm(library, update, title => {
        library.update({ ...library.current.definition, title })
        recovery.save()
        publication.refresh()
        changed()
      }, lineup, publication))
      return
    }
    if (record.definition.id === winterSeason.id) {
      artwork.refresh()
      body.append(artwork.element)
    } else body.append(element('p', 'season-hint', 'Rewards are locked. Open Simulator to review them or duplicate this season to make changes.'))
    body.append(publication.area)
  }
  return { element: root, render, discardLocal: recovery.clear, suspend() { stopPreview(); lineup.suspend(); artwork.suspend() } }
}
