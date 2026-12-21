import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { championshipSeasonForAccount } from '@/application/progression/cloudCupClient'
import type { SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { SEASON_CHAMPIONSHIP, type ChampionshipCup, type ChampionshipEntry, type ChampionshipStandings } from '@/domain/race/seasonChampionship'
import { createRaceIcon } from '@/ui/components/raceIcon'
import { button, createUiSurface, element } from '@/ui/dom'
import '@/styles/season-championship.css'

const deadline = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })
const statuses: Record<ChampionshipCup['status'], string> = {
  scheduled: 'Schedule pending', open: 'Open', settling: 'Finalizing', settled: 'Settled',
}

function cupSchedule(cups: readonly ChampionshipCup[]): HTMLElement {
  const list = element('ol', 'season-championship-calendar')
  cups.forEach((cup, index) => {
    const title = cup.title ?? `Cup ${index + 1}`
    const detail = `${statuses[cup.status]}${cup.endsAt && cup.status === 'open' ? ` · Closes ${deadline.format(cup.endsAt)} UTC` : ''}`
    const item = element('li')
    item.append(element('strong', '', title), element('span', '', detail))
    list.append(item)
  })
  return list
}

function pointsGap(mine: ChampionshipEntry | null, leader: ChampionshipEntry | undefined): string {
  if (!mine) return 'Publish a verified finish in a points position to join the standings.'
  if (!leader || mine.rank === 1) return 'You lead the championship.'
  const gap = leader.total - mine.total
  if (!gap) return 'Level on points with the leader.'
  return `${gap} ${gap === 1 ? 'point' : 'points'} behind the leader.`
}

function standingsEntry(entry: ChampionshipEntry, cups: readonly ChampionshipCup[], final: boolean): HTMLElement {
  const item = element('li', 'season-championship-entry')
  const heading = element('div', 'season-championship-entry-heading')
  heading.append(element('span', '', `#${entry.rank}`), element('strong', '', entry.mine ? `${entry.name} (you)` : entry.name),
    element('span', '', `${entry.total} pts`))
  item.append(heading)
  if (final && entry.rank === 1) {
    const trophy = element('div', 'season-championship-trophy')
    trophy.append(createRaceIcon('weekly', 'cup-icon'), element('strong', '', 'Season champion'))
    item.append(trophy)
  }
  const results = element('ul', 'season-championship-results')
  for (const result of entry.results) {
    const cupIndex = cups.findIndex(cup => cup.week === result.week)
    const title = cups[cupIndex]?.title ?? `Cup ${cupIndex + 1}`
    results.append(element('li', '', `${title} · ${result.points} pts${result.counted ? '' : ' (dropped)'}`))
  }
  item.append(results)
  return item
}

export function renderChampionshipStandings(standings: ChampionshipStandings, season?: Pick<SeasonDefinition, 'title'>): HTMLElement {
  const { cups, entries, mine, final } = standings
  const result = element('div', 'season-championship-content')
  const calendar = createUiSurface('section', 'season-championship-overview')
  if (season?.title) calendar.setAttribute('aria-label', `${season.title} Championship schedule`)
  const settled = cups.filter(cup => cup.status === 'settled').length
  const counted = Math.min(SEASON_CHAMPIONSHIP.countedCups, cups.length)
  calendar.append(element('h3', '', final ? 'Final standings' : `${settled} of ${cups.length} Cups settled`),
    element('p', '', counted === cups.length ? 'Every Cup score counts.' : `Your best ${counted} of ${cups.length} Cup scores count.`),
    cupSchedule(cups))
  result.append(calendar)
  const board = createUiSurface('section', 'season-championship-board', 'dense')
  board.append(element('p', '', entries.length ? pointsGap(mine, entries[0]) : 'Championship points appear after eligible Cups settle.'))
  const list = element('ol', 'season-championship-entries')
  for (const entry of entries) list.append(standingsEntry(entry, cups, final))
  if (mine && !entries.some(entry => entry.mine)) list.append(standingsEntry(mine, cups, final))
  board.append(list)
  result.append(board)
  return result
}

export function createSeasonChampionshipPanel(cloud: CloudProgressPort | undefined) {
  const root = createUiSurface('section', 'season-championship-panel', 'dense')
  const abort = new AbortController()
  const account = cloud?.snapshot()
  const owner = account?.userId
  const season = championshipSeasonForAccount(account)
  const epoch = cloud?.accountEpoch?.()
  const isCurrent = () => !abort.signal.aborted && cloud?.snapshot()?.userId === owner && cloud?.accountEpoch?.() === epoch

  async function load() {
    if (!owner || cloud?.requiresReconnect?.()) {
      root.replaceChildren(element('p', '', 'Connect your account to view season standings.'))
      return
    }
    if (!cloud?.seasonChampionship) {
      root.replaceChildren(element('p', '', 'Season standings are unavailable in this version.'))
      return
    }
    const status = element('p', '', 'Loading season standings…')
    status.setAttribute('role', 'status')
    root.replaceChildren(status)
    try {
      const standings = await cloud.seasonChampionship(abort.signal, season)
      if (isCurrent()) root.replaceChildren(renderChampionshipStandings(standings, season))
    } catch {
      if (!isCurrent()) return
      status.textContent = 'Could not load season standings.'
      root.append(button('Retry', 'season-championship-retry', () => { void load() }, 'button'))
    }
  }

  void load()
  return { element: root, cleanup: () => abort.abort() }
}
