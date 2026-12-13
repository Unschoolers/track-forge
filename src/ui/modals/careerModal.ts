import { CAREER_REACTIONS, type CareerReaction } from '@/domain/progression/reactionLoadout'
import { createRaceReaction } from '@/ui/components/raceReaction'
import type { AppSnapshot } from '@/application/appState'
import { type TrackId } from '@/domain/model'
import type { MasteryOverview } from '@/application/progression/masteryRecommendations'
import { createMasteryChallenges } from '@/ui/components/masteryChallenges'
import { claimableDriverLevels, driverLevel, driverLevelRewardCans, driverLevelThreshold, MAX_DRIVER_LEVEL, MAX_DRIVER_MASTERY_COURSES, type DriverProgressSnapshot } from '@/domain/progression/driverXp'
import { createCareerProgressBar, formatCareerXp } from '@/ui/components/careerShortcut'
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
  readonly race?: (trackId: TrackId) => void
}

function careerHero(progress: DriverProgressSnapshot): HTMLElement {
  const current = driverLevel(progress.totalXp)
  const { level, xp, required } = current
  const hero = createUiSurface('section', 'career-hero', 'artwork')
  const marker = createUiSurface('div', 'career-hero-level', 'dense')
  marker.append(element('span', 'career-kicker', 'DRIVER LEVEL'), element('strong', undefined, String(level)))
  const info = createUiSurface('div', 'career-hero-info', 'dense')
  const complete = level === MAX_DRIVER_LEVEL
  info.append(element('span', 'career-kicker', complete ? 'CAREER COMPLETE' : 'NEXT CHECKPOINT'),
    element('h3', undefined, 'Level ' + Math.min(MAX_DRIVER_LEVEL, level + 1)),
    createCareerProgressBar(xp, required),
    element('span', 'career-kicker career-lifetime-label', 'LIFETIME XP'),
    element('p', 'career-xp-copy', formatCareerXp(progress.totalXp, current)),
    element('p', 'career-xp-copy', complete ? 'Maximum level reached' : (required - xp).toLocaleString() + ' XP until your next reward'))
  hero.append(marker, info)
  return hero
}

function careerReactionReward(level: number, current: number): HTMLElement | undefined {
  const id = (Object.keys(CAREER_REACTIONS) as CareerReaction[]).find(id => CAREER_REACTIONS[id].level === level)
  if (!id) return undefined
  const row = element('span', 'career-reaction-reward')
  row.append(createRaceReaction(id, true), element('small', undefined, CAREER_REACTIONS[id].label + (current >= level ? ' · Unlocked' : ' · Reaction unlock')))
  return row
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
    element('small', undefined, driverLevelThreshold(level).toLocaleString() + ' lifetime XP · random cans'))
  const reaction = careerReactionReward(level, current)
  if (reaction) info.append(reaction)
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
  const maximum = MAX_DRIVER_LEVEL
  const list = element('ol', 'career-reward-path')
  const pending = claimableDriverLevels(career.progress)
  const first = pending[0] ?? Math.min(maximum, current + 1)
  const complete = current === maximum && pending.length === 0
  const section = createUiSurface('section', 'career-rewards', 'dense')
  const reward = createUiSurface('article', 'career-next-reward', 'dense')
  reward.dataset.rewardState = complete ? 'claimed' : pending.length ? 'ready' : 'locked'
  const cans = driverLevelRewardCans(first - 1, first)
  const rewardTitle = complete ? 'Career complete' : pending.length ? 'Next unclaimed reward' : 'Next level reward'
  const rewardCopy = element('div', 'career-next-reward-copy')
  rewardCopy.append(element('span', 'career-kicker', rewardTitle),
    element('strong', undefined, `Level ${first} · ${cans} paint cans`),
    element('small', undefined, `${driverLevelThreshold(first).toLocaleString()} lifetime XP`))
  const reaction = careerReactionReward(first, current)
  if (reaction) rewardCopy.append(reaction)
  const redeem = pending.length
    ? createMenuAction('Claim reward', 'claim-driver-level-' + first, () => claim(first), 'primary')
    : element('span', 'career-next-reward-status', complete ? '✓ Claimed' : 'Locked')
  if (redeem instanceof HTMLButtonElement) {
    redeem.disabled = career.readOnly
    redeem.setAttribute('aria-label', `Claim level ${first} reward of ${cans} paint cans`)
  }
  const stack = element('span', 'career-next-reward-art')
  stack.setAttribute('aria-hidden', 'true')
  stack.append(createSprayCanIcon('cyan'), createSprayCanIcon('silver'), createSprayCanIcon('turquoise'))
  reward.append(stack, rewardCopy, redeem)
  section.append(reward, element('p', 'career-section-caption career-milestone-caption', pending.length ? `${pending.length} earned rewards · earlier milestones remain below` : complete ? 'All Career rewards claimed.' : 'Keep racing to reach the next milestone.'), list)
  const more = createMenuAction('Explore more levels', 'career-more-levels', () => appendLevels(5))
  let displayed = 0
  function appendLevels(count: number): void {
    const end = Math.min(maximum, displayed + count)
    for (let level = displayed + 1; level <= end; level++) {
      if (level !== first) list.append(rewardNode(level, current, career, claim))
    }
    displayed = end
    more.hidden = displayed >= maximum
  }
  appendLevels(Math.min(maximum, Math.max(current + 5, first)))
  section.append(more)
  return section
}

export function createCareerModal(career: Career, overview: MasteryOverview | undefined, tab: Tab, actions: CareerActions): HTMLElement {
  const frame = createModalFrame('Career', 'The road to mastery', actions.close, 'career-modal')
  frame.overlay.dataset.modal = 'career'
  const tabs = element('nav', 'career-tabs')
  tabs.setAttribute('aria-label', 'Career view')
  for (const choice of ['rewards', 'mastery'] as const) {
    const control = createMenuAction(choice === 'rewards' ? 'Rewards' : 'Mastery', 'career-tab-' + choice, () => actions.select(choice))
    control.setAttribute('aria-pressed', String(tab === choice))
    tabs.append(control)
  }
  if (tab === 'rewards') frame.body.append(careerHero(career.progress))
  frame.body.append(tabs)
  if (career.readOnly) {
    frame.body.append(element('p', 'career-section-caption', career.error ?? 'Connect or wait for inventory synchronization to claim rewards.'))
    if (actions.refresh) frame.body.append(createMenuAction('Refresh Career', 'refresh-career', actions.refresh))
  }
  if (tab === 'mastery' && Object.keys(career.progress.mastery).length >= MAX_DRIVER_MASTERY_COURSES)
    frame.body.append(element('p', 'career-section-caption', 'Mastery storage is full. Existing mastery and regular XP remain available.'))
  frame.body.append(tab === 'rewards' ? rewardPath(career, actions.claim) : createMasteryChallenges(overview, career.readOnly, actions.race))
  return frame.overlay
}
