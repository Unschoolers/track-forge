import { adminDialogs } from '../adminDialog'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { SEASON_CHAMPIONSHIP } from '@/domain/progression/winterEdition'
import type { AdminCupCalendar, AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { titleArtworkByCar } from '@/ui/components/titlePresentation'
import { button, createUiSurface, element, statusText } from '@/ui/dom'
import { createSeasonPoster, seasonPromotion } from '@/ui/modals/promotion'
import { cupScheduleSummary } from '../cupScheduleSummary'
import { createCupSkinChoices } from '../contentStudio/cupSkinChoices'
import type { RacerClient } from '../contentStudio/racerClient'
import { createStudioNavigation } from '../studioNavigation'
import { createSeasonSimulator } from './panel'
import { createSeasonAuthor } from './author'
import { createSeasonLibrary, seasonState, type SeasonLibrary, type SeasonRequest } from './library'
import './workspace.css'

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
type Client = Pick<RacerClient, 'framing' | 'readAsset' | 'listAssets'>

function posterReader(library: SeasonLibrary) {
  return async (id: string) => id === library.current.definition.id ? library.poster : null
}

function seasonHeader(library: SeasonLibrary) {
  const season = library.current.definition
  const header = createUiSurface('div', 'season-poster admin-season-banner', 'artwork')
  const image = createSeasonPoster(seasonPromotion(season, posterReader(library)))
  const copy = element('div')
  const count = season.weeks.length
  const range = season.endsAt > season.startsAt ? `${dates.formatRange(season.startsAt, season.endsAt)} (local)` : 'Choose Cup dates'
  const best = Math.min(count, SEASON_CHAMPIONSHIP.countedCups)
  copy.append(element('h2', '', season.title || 'Untitled season'), element('span', 'admin-season-dates', range),
    element('p', '', `Best ${best} of ${count} Cups count · ${season.levels} pass levels`))
  header.append(image, copy)
  return header
}

function seasonSelection(library: SeasonLibrary, render: () => void, discardLocal: () => void) {
  const select = element('select', 'season-select')
  select.setAttribute('aria-label', 'Selected season')
  const current = () => library.current.definition
  function refresh() {
    const others = library.records.filter(record => record.definition.id !== current().id)
    const options = [library.current, ...others].map(item => {
      const name = item.definition.title || 'Untitled season'
      return new Option(`${seasonState(item)} · ${name}`, item.definition.id)
    })
    select.replaceChildren(...options)
    select.disabled = library.busy || !others.length
    select.hidden = !others.length
  }
  select.addEventListener('change', async () => {
    const item = library.records.find(row => row.definition.id === select.value)
    if (item && (!library.dirty || await adminDialogs.confirm('Discard unsaved changes?', 'Discard changes'))) {
      if (library.dirty) discardLocal()
      library.select(item)
      render()
    } else refresh()
  })
  return { select, refresh }
}

function seasonWeek(slot: AdminCupCalendarSlot, current: boolean, number: number,
  openCup: (week: number) => void, skinLabel: (id: string) => string): HTMLLIElement {
  const { car, week } = slot.configuration.snapshot
  const row = element('li', 'admin-season-entry')
  const link = button('', 'admin-season-open-cup', () => openCup(week), 'tf-menu-action admin-season-week')
  const image = element('img', 'admin-season-week-image')
  image.alt = ''; image.decoding = 'async'; image.src = titleArtworkByCar[car]
  link.dataset.week = String(week)
  if (current) link.setAttribute('aria-current', 'true')
  link.append(cupScheduleSummary(slot, current, image, skinLabel, { week: number }))
  row.append(link)
  return row
}

function createSeasonSchedule(client: Client, read: () => Promise<AdminCupCalendar | undefined>,
  openCup: (week: number) => void, library: SeasonLibrary) {
  const schedule = createUiSurface('section', 'admin-season-schedule', 'dense')
  const weeks = createUiSurface('ol', 'admin-season-weeks', 'dense')
  weeks.setAttribute('role', 'list')
  weeks.setAttribute('aria-label', 'Season Cup weeks')
  const banner = element('div', 'admin-season-cover')
  const status = statusText('admin-status')
  const skins = createCupSkinChoices(client)
  let generation = 0
  function render(calendar: AdminCupCalendar) {
    const season = library.current.definition
    weeks.replaceChildren(...season.weeks.map((week, index) => {
      const slot = calendar.slots.find(entry => entry.configuration.snapshot.week === week)
      if (!slot) {
        const window = library.windows.find(item => item.week === week)
        const forecast = window ? dates.formatRange(window.startsAt, window.endsAt) : 'Beyond the current schedule'
        const state = week < calendar.currentWeek ? 'Past Cup' : forecast
        return element('li', 'admin-season-entry admin-muted admin-season-missing', `Week ${index + 1} · ${state}`)
      }
      return seasonWeek(slot, calendar.currentWeek === week, index + 1, openCup, skins.label)
    }))
  }
  async function refresh(ready?: Promise<void>) {
    const ticket = ++generation
    status.textContent = 'Loading Cup schedule…'
    weeks.replaceChildren()
    banner.replaceChildren(seasonHeader(library))
    try {
      const [calendar] = await Promise.all([read(), skins.refresh(), ready])
      if (ticket !== generation) return
      if (!calendar) throw new Error('Season schedule unavailable.')
      banner.replaceChildren(seasonHeader(library))
      render(calendar)
      status.textContent = library.current.definition.weeks.length ? '' : 'Choose Cup dates in Editor.'
    } catch (error) {
      if (ticket !== generation) return
      status.textContent = error instanceof Error ? error.message : 'Season schedule unavailable.'
      const retry = element('li')
      retry.append(button('Retry schedule', 'admin-season-retry', () => { void refresh() }, 'tf-menu-action'))
      weeks.append(retry)
    }
  }
  schedule.append(status, skins.status, weeks)
  return { element: schedule, banner, refresh, suspend() { generation++ } }
}

/** Selecting or editing a definition never writes progression. Keep one local rehearsal per selection. */
export function createSeasonWorkspace(client: Client, read: () => Promise<AdminCupCalendar | undefined>,
  openCup: (week: number) => void, onSchedule: (active: boolean) => void, request: SeasonRequest) {
  const root = element('div', 'admin-list admin-season-workspace')
  const library = createSeasonLibrary(request)
  const selection = seasonSelection(library, activate, () => editor.discardLocal())
  const message = statusText('season-hint')
  const schedule = createSeasonSchedule(client, read, openCup, library)
  const editor = createSeasonAuthor(library, client.framing, selection.refresh)
  const simulation = element('div', 'season-simulation')
  let rehearsed = winterSeason
  let preview = createSeasonSimulator(client.framing.read, rehearsed, library.windows, posterReader(library))
  simulation.append(preview.element)
  const views = [schedule.element, editor.element, simulation]
  const nav = createStudioNavigation(views, ['Cup schedule', 'Editor', 'Simulator'], 0, 'season', activate)
  let disposed = false
  const context = element('div', 'admin-season-context')
  context.append(selection.select, message, schedule.banner)
  root.append(nav.element, context, ...views)
  function activate() {
    selection.refresh()
    onSchedule(!schedule.element.hidden)
    schedule.suspend()
    if (editor.element.hidden) editor.suspend()
    if (!schedule.element.hidden) return void refresh()
    if (!editor.element.hidden) return editor.render()
    const season = library.current.definition
    if (season.endsAt <= season.startsAt) {
      simulation.replaceChildren(element('p', 'season-hint', 'Choose Cup dates in Editor before simulating.'))
      return
    }
    if (rehearsed !== season) {
      preview.dispose()
      rehearsed = season
      preview = createSeasonSimulator(client.framing.read, rehearsed, library.windows, posterReader(library))
    }
    simulation.replaceChildren(preview.element)
    preview.resume()
  }
  async function load() {
    try {
      await library.load()
      if (disposed) return
      message.textContent = ''
      selection.refresh()
      if (!schedule.element.hidden) return
      activate()
    } catch (error) {
      if (disposed) return
      message.textContent = error instanceof Error ? error.message : 'Could not load seasons.'
      message.append(button('Retry', 'season-load-retry', () => { void load() }, 'tf-menu-action'))
    }
  }
  function refresh(explicit = false) {
    if (schedule.element.hidden) return Promise.resolve()
    return schedule.refresh(explicit || !library.loaded ? load() : undefined)
  }
  selection.refresh()
  return {
    element: root, refresh, scheduleActive: () => !schedule.element.hidden,
    showSchedule() { editor.suspend(); nav.show(0) },
    suspend() { schedule.suspend(); editor.suspend(); preview.suspend() },
    dispose() { disposed = true; schedule.suspend(); editor.suspend(); preview.dispose(); root.replaceChildren() },
  }
}
