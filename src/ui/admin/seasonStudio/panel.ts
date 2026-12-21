import { PASS_NAME } from '@/domain/gameBrand'
import { PAINT_RARITIES } from '@/domain/progression/carPaint'
import { FORGE_DAILY_QUESTS, FORGE_PASS, forgeLevel, forgeSpinCount } from '@/domain/progression/forgePass'
import { completedQuests, isRewardComplete, periodIds, QUEST_KINDS, QUEST_RULES } from '@/domain/progression/quests'
import { createPassShortcut } from '@/ui/components/passShortcut'
import { createRewardProgress } from '@/ui/components/rewardRow'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction, createMenuChoices } from '@/ui/menu/menuControls'
import { winterPromotion } from '@/ui/modals/promotion'
import { createSeasonPreviews, type PracticeOutcome, type SeasonPreviews } from './previews'
import type { FramingClient } from './cardFraming'
import { rewardGallery } from './rewards'
import { SeasonSession } from './session'
import './seasonStudio.css'

const calendarDays = periodIds(FORGE_PASS.endsAt).daily - periodIds(FORGE_PASS.startsAt).daily
const date = new Intl.DateTimeFormat('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })
const tiers = ['Regular', 'Advanced'] as const
const sections = ['Progress', 'Games', 'Rewards'] as const
type Section = typeof sections[number]

function campaign(session: SeasonSession, previews: SeasonPreviews) {
  const area = createUiSurface('section', 'season-campaign', 'dense')
  const poster = createUiSurface('div', 'season-poster', 'artwork')
  const image = element('img')
  image.src = winterPromotion.artwork
  image.alt = winterPromotion.artworkAlt
  const dates = date.formatRange(FORGE_PASS.startsAt, FORGE_PASS.endsAt - 1)
  const copy = element('div')
  copy.append(element('span', '', `${dates} UTC`), element('h2', '', FORGE_PASS.title))
  poster.append(image, copy)
  const banner = createMenuAction('Preview banner', 'season-banner', previews.banner)
  banner.append(element('small', '', previews.bannerState))
  const shortcut = createUiSurface('div', 'home-screen season-shortcut', 'dense')
  shortcut.append(createPassShortcut(session.progress, () => previews.pass(), previews.advanced))
  area.append(poster, banner, shortcut, createMenuAction('Preview championship', 'season-championship-preview', previews.championship))
  return area
}

function simulationControls(session: SeasonSession, advanced: boolean, update: () => void) {
  const section = createUiSurface('section', 'season-clock', 'dense')
  const complete = isRewardComplete(session.ledger.daily, 'daily', 'bonus')
  const finalDay = session.day === calendarDays
  const level = forgeLevel(session.progress)
  const header = element('div', 'season-row')
  const today = session.ended ? 'Season ended' : `Day ${session.day} of ${calendarDays}`
  header.append(element('h3', '', today), element('span', '', `${date.format(session.now)} UTC`))
  const meter = createRewardProgress(`${PASS_NAME} levels`, level, FORGE_PASS.levels)
  const finish = createMenuAction(complete ? 'Complete next day' : 'Complete day', 'season-complete', () => {
    if (complete) session.nextDay()
    session.completeDay()
    update()
  }, 'primary')
  finish.disabled = session.ended || (complete && finalDay) || level === FORGE_PASS.levels
  const next = createMenuAction(finalDay ? 'End season' : 'Next day', 'season-next-day', () => {
    session.nextDay()
    update()
  })
  next.disabled = session.ended
  const controls = element('div', 'season-actions')
  const cup = createMenuAction('Complete Weekly Cup', 'season-complete-cup', () => {
    session.completeCup()
    update()
  })
  cup.disabled = !session.canCompleteCup
  controls.append(finish, next, cup)
  const status = element('p', 'season-hint')
  status.setAttribute('role', 'status')
  if (level === FORGE_PASS.levels) status.textContent = advanced ? 'Pass complete. Santa’s Sleigh is unlocked.' : 'Pass complete.'
  else if (session.ended) status.textContent = 'New unlocks have ended. You can still use earned spins.'
  else if (complete) status.textContent = 'Today’s quests are complete. View the pass to try your rewards.'
  else status.textContent = `Complete any ${FORGE_DAILY_QUESTS} daily quests or simulate a Cup finish to earn a level.`
  section.append(header, meter, controls, status)
  return section
}

function scenarioControls(session: SeasonSession, reset: (level: number) => void, update: () => void) {
  const controls = element('div', 'season-scenarios')
  const select = element('select')
  select.setAttribute('aria-label', 'Load a season scenario')
  select.append(new Option('Load scenario…', ''), new Option(`Full pass · Level ${FORGE_PASS.levels}`, String(FORGE_PASS.levels)))
  if (!session.ended) select.append(new Option('Last day · Keep progress', 'last'), new Option('Season ended · Keep progress', 'end'))
  const milestones = element('optgroup')
  milestones.label = 'Start fresh at a milestone'
  for (let day = 1; day < FORGE_PASS.levels; day++) milestones.append(new Option(`After level ${day}`, String(day)))
  select.append(milestones)
  select.addEventListener('change', () => {
    if (!select.value) return
    if (select.value === 'last' || select.value === 'end') {
      while (session.day < calendarDays) session.nextDay()
      if (select.value === 'end') session.nextDay()
      update()
    } else reset(Number(select.value))
  })
  controls.append(select, createMenuAction('Reset', 'season-reset', () => reset(0)))
  return controls
}

function tasks(session: SeasonSession, previews: SeasonPreviews, update: () => void) {
  const group = createUiSurface('section', 'season-tasks', 'dense')
  const { daily } = session.ledger
  const heading = element('div', 'season-row')
  heading.append(element('h3', '', 'Daily quests'), element('span', '', `${completedQuests(daily, 'daily')}/${QUEST_KINDS.length}`))
  group.append(heading)
  for (const kind of QUEST_KINDS) {
    const done = isRewardComplete(daily, 'daily', kind)
    const task = createMenuAction(QUEST_RULES[kind].label, `season-task-${kind}`, () => {
      session.completeTask(kind)
      update()
    })
    task.disabled = session.ended || done
    task.dataset.done = String(done)
    task.append(element('span', '', done ? 'Done' : 'Complete'))
    group.append(task)
  }
  group.append(createMenuAction('View quests & paints', 'season-quests', () => previews.quests()))
  return group
}

function games(session: SeasonSession, previews: SeasonPreviews) {
  const group = createUiSurface('section', 'season-game', 'dense')
  const tile = element('div', 'season-game-heading')
  const description = element('div')
  description.append(element('h3', '', 'Paint Wheel'), element('p', 'season-hint', 'Practice as often as you like. Pass spins stay untouched.'))
  tile.append(element('span', 'forge-wheel-icon'), description)
  const choices = ['Random', ...PAINT_RARITIES] as const
  const picker = createMenuChoices<PracticeOutcome>('Practice result', choices.map(value => ({ value, label: value })),
    previews.outcome, value => { previews.outcome = value })
  const play = createMenuAction('Play practice spin', 'season-practice', previews.practice, 'primary')
  const count = session.progress ? forgeSpinCount(session.progress, previews.advanced) : 0
  const earned = createMenuAction(`Use pass spin (${count})`, 'season-spin', () => previews.pass('wheel'))
  earned.disabled = count === 0
  group.append(tile, picker.element, play, earned)
  if (!count) {
    const closed = session.ended || forgeLevel(session.progress) === FORGE_PASS.levels
    group.append(element('p', 'season-hint', closed ? 'No pass spins left. Try a practice spin.' : 'Complete a day in Progress to earn a pass spin.'))
  }
  return group
}

/** The simulation stays local. Only artwork placement uses the scoped publishing client. */
export function createSeasonStudio(framing?: FramingClient) {
  const root = createUiSurface('section', 'season-studio', 'dense')
  const session = new SeasonSession()
  const previews = createSeasonPreviews(session, render, framing)
  const controls = createUiSurface('section', 'season-controls', 'dense')
  const stage = element('div', 'season-stage')
  const modes = createMenuChoices<Section>('Studio view', sections.map(value => ({ value, label: value })), 'Progress', paint)
  modes.element.classList.add('season-modes')
  const notice = element('p', 'season-notice', 'Preview only · No player data changes')
  const tier = createMenuChoices('Preview pass access', tiers.map(value => ({ value, label: value })), 'Advanced', value => {
    previews.advanced = value === 'Advanced'
    render()
    tier.element.querySelector<HTMLInputElement>('input:checked')?.focus({ preventScroll: true })
  })
  controls.append(tier.element, modes.element, stage)
  let section: Section = 'Progress'

  function paint(next: Section) {
    section = next
    notice.textContent = framing && section === 'Rewards' ? 'Open a card to adjust and publish its placement.' : 'Preview only · No player data changes'
    if (section === 'Rewards') stage.replaceChildren(rewardGallery(session.progress, previews))
    else if (section === 'Games') stage.replaceChildren(games(session, previews))
    else stage.replaceChildren(simulationControls(session, previews.advanced, render), scenarioControls(session, reset, render),
      tasks(session, previews, render))
  }

  function render() {
    const focused = root.querySelector<HTMLElement>(':focus')?.dataset.action
    root.replaceChildren(notice, campaign(session, previews), controls)
    paint(section)
    if (focused) root.querySelector<HTMLElement>(`[data-action="${focused}"]`)?.focus({ preventScroll: true })
  }

  function reset(level: number) {
    previews.reset()
    session.jump(level)
    render()
  }

  render()
  return { element: root, suspend: previews.suspend, dispose() { previews.reset(); session.reset(); root.replaceChildren() } }
}
