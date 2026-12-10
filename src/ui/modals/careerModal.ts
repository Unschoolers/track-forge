import type { AppSnapshot } from '@/application/appState'
import { courseIdentity } from '@/application/race/raceRecords'
import { OFFICIAL_COURSES } from '@/domain/track/officialCircuits'
import { CAR_IDS, type Track } from '@/domain/model'
import { claimableDriverLevels, driverLevel, driverLevelRewardCans, MAX_DRIVER_MASTERY_COURSES, emptyTrackMastery, masteryStars, type DriverProgressSnapshot, type TrackMastery } from '@/domain/progression/driverXp'
import { createCareerProgressBar } from '@/ui/components/careerShortcut'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { createUiSurface, element } from '@/ui/dom'

type Tab = 'rewards' | 'mastery'
type Career = NonNullable<AppSnapshot['career']>
interface CareerActions {
  readonly close: () => void
  readonly select: (tab: Tab) => void
  readonly claim: (level: number) => void
  readonly refresh?: () => void
}

function careerHero(progress: DriverProgressSnapshot): HTMLElement {
  const { level, xp, required } = driverLevel(progress.totalXp)
  const hero = createUiSurface('section', 'career-hero', 'artwork')
  const marker = createUiSurface('div', 'career-hero-level', 'dense')
  marker.append(element('span', 'career-kicker', 'DRIVER LEVEL'), element('strong', undefined, String(level)))
  const info = createUiSurface('div', 'career-hero-info', 'dense')
  info.append(element('span', 'career-kicker', 'NEXT CHECKPOINT'),
    element('h3', undefined, 'Level ' + (level + 1)),
    createCareerProgressBar(xp, required),
    element('p', 'career-xp-copy', xp.toLocaleString() + ' / ' + required.toLocaleString() + ' XP'))
  hero.append(marker, info)
  return hero
}

function rewardNode(level: number, current: number, career: Career, claim: CareerActions['claim']): HTMLElement {
  const claimed = career.progress.claimedLevels?.includes(level) ?? false
  const ready = !claimed && level <= current
  const node = element('li', 'career-node')
  node.dataset.rewardState = claimed ? 'claimed' : ready ? 'ready' : 'locked'
  node.dataset.level = String(level)
  const marker = element('span', 'career-node-marker', String(level).padStart(2, '0'))
  const row = createUiSurface('article', 'career-reward-row', 'dense')
  const art = createUiSurface('div', 'career-reward-art', 'artwork')
  const cans = element('span', 'career-can-stack')
  cans.append(createSprayCanIcon('cyan'), createSprayCanIcon('silver'), createSprayCanIcon('turquoise'))
  art.append(cans, element('strong', undefined, '×' + driverLevelRewardCans(level - 1, level)))
  const info = element('div', 'career-reward-info')
  info.append(element('strong', undefined, 'Paint drop'),
    element('small', undefined, (500 * (2 ** level - 1)).toLocaleString() + ' lifetime XP · random cans'))
  row.append(art, info)
  if (ready) {
    const control = createMenuAction('Claim', 'claim-driver-level-' + level, () => claim(level), 'primary')
    control.disabled = career.readOnly
    control.setAttribute('aria-label', 'Claim level ' + level + ' reward')
    row.append(control)
  } else row.append(element('span', 'career-node-status', claimed ? '✓ Claimed' : 'Locked'))
  node.append(marker, row)
  return node
}

function rewardPath(career: Career, claim: CareerActions['claim']): HTMLElement {
  const current = driverLevel(career.progress.totalXp).level
  const maximum = driverLevel(Number.MAX_SAFE_INTEGER).level
  const list = element('ol', 'career-reward-path')
  const pending = claimableDriverLevels(career.progress)
  const first = pending[0] ?? Math.max(1, current + 1)
  const section = createUiSurface('section', 'career-rewards', 'dense')
  section.append(element('p', 'career-section-caption', pending.length ? pending.length + ' rewards ready to claim' : 'Keep racing. Your next reward awaits.'), list)
  const more = createMenuAction('Explore more levels', 'career-more-levels', () => appendLevels(5))
  let displayed = 0
  function appendLevels(count: number): void {
    const end = Math.min(maximum, displayed + count)
    for (let level = displayed + 1; level <= end; level++) list.append(rewardNode(level, current, career, claim))
    displayed = end
    more.hidden = displayed >= maximum
  }
  appendLevels(Math.min(maximum, Math.max(current + 5, first)))
  section.append(more)
  return section
}

function masteryObjectives(mastery: TrackMastery): HTMLElement {
  const list = element('ul', 'career-objectives')
  const objectives: readonly [string, boolean][] = [
    ['Win a race', mastery.winningCars.length > 0],
    ['Win on Hard', mastery.hardWin],
    ['Finish without recovery', mastery.cleanFinish],
    ['Beat your personal ghost', mastery.beatPersonalGhost],
    ['Win with all four cars (' + mastery.winningCars.length + '/' + CAR_IDS.length + ')', CAR_IDS.every(car => mastery.winningCars.includes(car))],
  ]
  for (const [label, complete] of objectives) {
    const item = element('li', undefined, (complete ? '✓ ' : '○ ') + label)
    item.dataset.complete = String(complete)
    list.append(item)
  }
  return list
}

function masteryPath(progress: DriverProgressSnapshot, tracks: readonly Track[]): HTMLElement {
  const section = createUiSurface('section', 'career-mastery', 'dense')
  const known = new Map<string, Track>()
  for (const track of [...OFFICIAL_COURSES.map(course => course.track), ...tracks]) known.set(courseIdentity(track), track)
  const entries = [...known].sort((a, b) => masteryStars(progress.mastery[b[0]] ?? emptyTrackMastery()) - masteryStars(progress.mastery[a[0]] ?? emptyTrackMastery()))
  for (const [identity, track] of entries) {
    const mastery = progress.mastery[identity] ?? emptyTrackMastery()
    const item = element('details', 'career-mastery-track')
    const summary = element('summary')
    summary.append(element('strong', undefined, track.name), element('span', 'career-mastery-stars', '★'.repeat(masteryStars(mastery)) + '☆'.repeat(5 - masteryStars(mastery))))
    item.append(summary, masteryObjectives(mastery))
    section.append(item)
  }
  const savedCourses = Object.keys(progress.mastery)
  if (savedCourses.length >= MAX_DRIVER_MASTERY_COURSES) section.prepend(element('p', 'career-section-caption', 'Mastery storage is full. Existing mastery and regular XP remain available.'))
  const missing = savedCourses.filter(identity => !known.has(identity)).length
  if (missing) section.append(element('p', 'career-section-caption', missing + ' saved course masteries are not in this device’s library.'))
  return section
}

export function createCareerModal(career: Career, tracks: readonly Track[], tab: Tab, actions: CareerActions): HTMLElement {
  const frame = createModalFrame('Career', 'The road to mastery', actions.close, 'career-modal')
  frame.overlay.dataset.modal = 'career'
  const tabs = element('nav', 'career-tabs')
  tabs.setAttribute('aria-label', 'Career view')
  for (const choice of ['rewards', 'mastery'] as const) {
    const control = createMenuAction(choice === 'rewards' ? 'Rewards' : 'Mastery', 'career-tab-' + choice, () => actions.select(choice))
    control.setAttribute('aria-pressed', String(tab === choice))
    tabs.append(control)
  }
  frame.body.append(careerHero(career.progress), tabs)
  if (career.readOnly) {
    frame.body.append(element('p', 'career-section-caption', career.error ?? 'Connect or wait for inventory synchronization to claim rewards.'))
    if (actions.refresh) frame.body.append(createMenuAction('Refresh Career', 'refresh-career', actions.refresh))
  }
  frame.body.append(tab === 'rewards' ? rewardPath(career, actions.claim) : masteryPath(career.progress, tracks))
  return frame.overlay
}
