import { FORGE_PASS, SEASON_CHAMPIONSHIP } from '@/domain/progression/winterEdition'
import type { AdminCupCalendar } from '@/domain/race/adminCupCalendar'
import { button, createUiSurface, element } from '@/ui/dom'
import { winterPromotion } from '@/ui/modals/promotion'
import { createCupScheduleArt } from '../cupScheduleArt'
import { cupScheduleSummary } from '../cupScheduleSummary'
import { createCupSkinChoices } from '../contentStudio/cupSkinChoices'
import type { RacerClient } from '../contentStudio/racerClient'
import { createStudioNavigation } from '../studioNavigation'
import { createSeasonSimulator } from './panel'
import { createSeasonEditor } from './editor'
import './workspace.css'

const dates = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

function seasonHeader() {
  const header = createUiSurface('div', 'season-poster admin-season-banner', 'artwork')
  const image = element('img')
  image.alt = ''
  image.src = winterPromotion.artwork
  const copy = element('div')
  const { countedCups, weeks } = SEASON_CHAMPIONSHIP
  copy.append(element('span', '', `Pass · ${dates.formatRange(FORGE_PASS.startsAt, FORGE_PASS.endsAt)} (local)`),
    element('h2', '', FORGE_PASS.title),
    element('p', '', `Best ${countedCups} of ${weeks.length} Cups count · ${FORGE_PASS.levels} pass levels`))
  header.append(image, copy)
  return header
}

function renderWeeks(calendar: AdminCupCalendar, openCup: (week: number) => void,
  art: ReturnType<typeof createCupScheduleArt>, skinLabel: (id: string) => string) {
  return SEASON_CHAMPIONSHIP.weeks.map((week, index) => {
    const slot = calendar.slots.find(entry => entry.configuration.snapshot.week === week)
    if (!slot) {
      const state = week < calendar.currentWeek ? 'Past Cup' : 'Beyond the current schedule'
      return element('p', 'admin-muted admin-season-missing', `Week ${index + 1} · ${state}`)
    }
    const link = button('', 'admin-season-open-cup', () => openCup(week), 'tf-menu-action admin-season-week')
    link.dataset.week = String(week)
    link.append(cupScheduleSummary(slot, calendar.currentWeek === week, art(slot), skinLabel, 'season'))
    return link
  })
}

/** Keep the owner calendar and its network lifetime separate from local pass simulation. */
export function createSeasonWorkspace(client: Pick<RacerClient, 'framing' | 'readAsset' | 'listAssets'>,
  read: () => Promise<AdminCupCalendar | undefined>, openCup: (week: number) => void, onSchedule: (active: boolean) => void) {
  const root = element('div', 'admin-list admin-season-workspace')
  const preview = createSeasonSimulator(client.framing.read)
  const editor = createSeasonEditor(client.framing)
  const schedule = createUiSurface('section', 'admin-season-schedule', 'dense')
  const weeks = element('div', 'admin-season-weeks')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  const skins = createCupSkinChoices(client)
  const views = [schedule, editor.element, preview.element]
  const nav = createStudioNavigation(views, ['Cup schedule', 'Editor', 'Simulator'], 0, 'season', () => {
    onSchedule(!schedule.hidden)
    if (!schedule.hidden) return void refresh()
    generation++
    if (!editor.element.hidden) editor.refresh()
    else preview.resume()
  })
  schedule.append(seasonHeader(), status, skins.status, weeks)
  editor.element.prepend(seasonHeader())
  root.append(nav.element, ...views)
  let generation = 0

  async function refresh() {
    if (schedule.hidden) return
    const ticket = ++generation
    status.textContent = 'Loading Cup schedule…'
    weeks.replaceChildren()
    try {
      const [calendar] = await Promise.all([read(), skins.refresh()])
      if (ticket !== generation) return
      if (!calendar) throw new Error('Season schedule unavailable.')
      weeks.replaceChildren(...renderWeeks(calendar, openCup, createCupScheduleArt(client), skins.label))
      status.textContent = ''
    } catch (error) {
      if (ticket !== generation) return
      status.textContent = error instanceof Error ? error.message : 'Season schedule unavailable.'
      weeks.append(button('Retry schedule', 'admin-season-retry', () => { void refresh() }, 'tf-menu-action'))
    }
  }

  return {
    element: root, refresh, scheduleActive: () => !schedule.hidden,
    showSchedule: () => nav.show(0),
    suspend() { generation++; editor.suspend(); preview.suspend() },
    dispose() { generation++; editor.suspend(); preview.dispose(); root.replaceChildren() },
  }
}
