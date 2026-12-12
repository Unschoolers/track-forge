import { createRaceIcon } from '@/ui/components/raceIcon'
import { featuredPaintCar } from '@/domain/progression/carPaint'
import { createPaintCollection } from '@/ui/components/paintCollection'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { createRewardProgress, createRewardStatus } from '@/ui/components/rewardRow'
import type { QuestSnapshot } from '@/application/progression/questService'
import { claimableRewards, completedQuests, isRewardComplete, pendingQuestRewards, rewardCans, QUEST_KINDS, QUEST_RULES, type QuestClaim, type QuestPeriod, type QuestProgress, type QuestReward } from '@/domain/progression/quests'
import { button, createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'
import { vehicleBitmapUrl } from '@/presentation/vehicleBitmapArt'

const questIcons = { build: 'curated', finish: 'classic', win: 'weekly', multiplayer: 'nearby', ghost: 'ghost' } as const

function rewardControl(progress: QuestProgress, period: QuestPeriod, reward: QuestReward, claim: (request: QuestClaim) => void): HTMLElement {
  const cans = rewardCans(period, reward)
  const claimed = progress.claimed.includes(reward)
  const ready = !claimed && isRewardComplete(progress, period, reward)
  const label = reward === 'bonus' ? 'Completion bonus' : QUEST_RULES[reward].label
  const control = ready
    ? createMenuAction('', `claim-${period}-${reward}`, () => claim({ period, periodId: progress.id, reward }), 'primary')
    : element('span', 'quest-reward-status')
  control.classList.add('quest-reward')
  control.dataset.rewardState = claimed ? 'redeemed' : ready ? 'ready' : 'locked'
  control.append(createRewardStatus(cans, claimed ? 'earned' : ready ? 'claimable' : 'locked'))
  if (ready) {
    control.setAttribute('aria-label', `Redeem ${cans} paint ${cans === 1 ? 'can' : 'cans'} — ${period} ${label}`)
    control.append(element('span', 'quest-reward-caption', 'Redeem'))
  } else {
    control.append(element('span', 'quest-reward-caption', claimed ? 'Redeemed' : 'Locked'))
  }
  return control
}

function preferredQuestPeriod(daily: number, weekly: number): QuestPeriod {
  return daily === 0 && weekly > 0 ? 'weekly' : 'daily'
}

const QUEST_PERIOD_VIEW = {
  daily: { label: 'Daily', title: 'Daily quests', days: 1 },
  weekly: { label: 'Weekly', title: 'Weekly quests', days: 7 },
} as const

function appendQuestSync(questView: HTMLElement, snapshot: QuestSnapshot, reconnect?: () => void): void {
  const { error } = snapshot
  if (snapshot.source === 'cloud') {
    const status = element('p', 'quest-sync-status' + (error ? ' quest-sync-status--error' : ''))
    status.setAttribute(error ? 'role' : 'aria-live', error ? 'alert' : 'polite')
    status.textContent = error ? `Sync issue · ${error}` : snapshot.readOnly ? 'Syncing account progress…' : 'Synced to your account'
    questView.append(status)
    if (error && reconnect) questView.append(createMenuAction('Reconnect account', 'quest-reconnect', reconnect))
  }
}

export function createQuestsModal(snapshot: QuestSnapshot, close: () => void, claim: (request: QuestClaim) => void,
  selected?: QuestPeriod, select?: (period: QuestPeriod) => void,
  claimAll?: (requests: readonly QuestClaim[], period: QuestPeriod) => void,
  reconnect?: () => void): HTMLElement {
  const { ledger, error } = snapshot
  const pending = pendingQuestRewards(ledger)
  const frame = createModalFrame('Quests', '', close, 'quests-modal')
  const title = frame.header.querySelector('.modal-title')
  frame.header.querySelector('.modal-subtitle')?.remove()
  frame.overlay.dataset.modal = 'quests'
  if (snapshot.unavailable) {
    const status = element('p', 'quest-sync-status quest-sync-status--error')
    status.setAttribute('role', 'alert')
    status.append(element('strong', undefined, 'Quest sync unavailable'), element('span', undefined, error ?? 'Cloud inventory is unavailable.'))
    frame.body.append(status)
    if (reconnect) frame.body.append(createMenuAction('Reconnect account', 'quest-reconnect', reconnect, 'primary'))
    return frame.overlay
  }
  const available = (period: QuestPeriod) => claimableRewards(ledger[period], period)
  let active = selected ?? preferredQuestPeriod(available('daily').length, available('weekly').length)
  const readyCans = (['daily', 'weekly'] as const).reduce((sum, period) =>
    sum + available(period).reduce((total, reward) => total + rewardCans(period, reward), 0), 0)
  const toolbar = element('div', 'quest-toolbar')
  const collectionButton = createMenuAction('My paints', 'quest-paint-collection', () => showCollection(true))
  collectionButton.classList.add('quest-collection-action')
  collectionButton.prepend(createSprayCanIcon())
  toolbar.append(collectionButton)
  const questView = element('div', 'quest-view')
  const collectionView = element('div', 'quest-view')
  collectionView.hidden = true
  const back = createMenuAction('← Back to quests', 'quest-collection-back', () => showCollection(false))
  collectionView.append(back, createPaintCollection(ledger))
  function showCollection(show: boolean): void {
    questView.hidden = show
    collectionView.hidden = !show
    if (title) title.textContent = show ? 'Paint collection' : 'Quests'
    frame.overlay.querySelector('[role="dialog"]')?.setAttribute('aria-label', show ? 'Paint collection' : 'Quests')
    frame.body.scrollTop = 0
    ;(show ? back : collectionButton).focus({ preventScroll: true })
  }
  if (pending) {
    const ready = element('span', 'quest-ready-amount', `+${readyCans} cans ready`)
    ready.setAttribute('role', 'status')
    toolbar.append(ready)
    if (pending > 1 && claimAll) {
      toolbar.append(createMenuAction('Redeem all', 'claim-all-quests', () => {
        const requests = (['daily', 'weekly'] as const).flatMap(period =>
          available(period).map(reward => ({ period, periodId: ledger[period].id, reward })))
        claimAll(requests, active)
      }, 'primary'))
    }
  }
  const tabs = element('nav', 'quest-tabs')
  tabs.setAttribute('aria-label', 'Quest period')
  const tabButtons = new Map<QuestPeriod, HTMLButtonElement>()
  const sections = new Map<QuestPeriod, HTMLElement>()
  function setPeriod(period: QuestPeriod): void {
    active = period
    for (const [id, section] of sections) section.hidden = id !== active
    for (const [id, tab] of tabButtons) tab.setAttribute('aria-pressed', String(id === active))
  }
  for (const period of ['daily', 'weekly'] as const) {
    const tab = button('', `quest-period-${period}`, () => {
      if (period === active) return
      if (select) select(period)
      else setPeriod(period)
    }, 'quest-tab')
    const label = QUEST_PERIOD_VIEW[period].label
    tab.append(element('span', undefined, label))
    const ready = available(period).length
    if (ready) tab.append(element('span', 'quest-tab-ready', String(ready)))
    tab.setAttribute('aria-label', ready ? `${label}, ${ready} rewards ready` : label)
    tabs.append(tab)
    tabButtons.set(period, tab)
  }
  appendQuestSync(questView, snapshot, reconnect)
  const featured = featuredPaintCar(ledger.weekly.id)
  const featuredLabel = featured.charAt(0).toUpperCase() + featured.slice(1)
  const weeklyFeature = createUiSurface('section', 'quest-weekly-feature', 'artwork')
  weeklyFeature.setAttribute('aria-label', 'Weekly paint boost')
  const featuredCar = element('img', 'quest-featured-car')
  featuredCar.src = vehicleBitmapUrl(featured)
  featuredCar.alt = `${featuredLabel} car`
  featuredCar.decoding = 'async'
  const weeklyCopy = element('div', 'quest-weekly-copy')
  weeklyCopy.append(element('span', 'quest-weekly-kicker', 'THIS WEEK'),
    element('strong', undefined, `${featuredLabel} paint boost`),
    element('span', undefined, 'Weekly rewards: ' + featuredLabel + ' paints only'))
  weeklyFeature.append(featuredCar, weeklyCopy,
    element('span', 'quest-daily-eligibility', 'Daily · all cars'))
  questView.append(toolbar, weeklyFeature, tabs)
  frame.body.append(questView, collectionView)
  if (error) {
    const message = element('p', 'modal-subtitle', error)
    message.setAttribute('role', 'alert')
    frame.body.append(message)
  }
  const periods = element('div', 'quest-periods')
  for (const period of ['daily', 'weekly'] as const) {
    const section = element('section', 'quest-period')
    sections.set(period, section)
    const progress = ledger[period]
    const complete = completedQuests(progress, period)
    const heading = element('div', 'quest-period-heading')
    heading.append(element('h3', 'quest-period-title', QUEST_PERIOD_VIEW[period].title),
      element('span', 'quest-period-count', `${complete}/5`))
    const resetAt = new Date((progress.id + QUEST_PERIOD_VIEW[period].days) * 86_400_000)
    const reset = element('p', 'quest-reset', `Resets ${new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(resetAt)}`)
    reset.title = resetAt.toISOString()
    const overall = element('progress', 'quest-overall-progress')
    overall.max = QUEST_KINDS.length
    overall.value = complete
    overall.setAttribute('aria-label', `${period} quests completed`)
    const bonus = element('div', 'quest-row quest-bonus')
    const details = element('div', 'quest-detail')
    const bonusReady = available(period).includes('bonus')
    details.append(element('strong', 'quest-label', 'Completion bonus'),
      element('span', 'quest-reset', complete === 5 && bonusReady ? '5/5 complete · redeem your bonus' : `Complete all five · ${complete}/5`))
    bonus.append(createRaceIcon('bonus', 'quest-kind-icon'), details, rewardControl(progress, period, 'bonus', claim))
    if (complete === 5 && bonusReady) bonus.classList.add('quest-bonus--ready')
    section.append(heading, reset, overall)
    if (complete === 5 && bonusReady) section.append(bonus)
    for (const kind of QUEST_KINDS) {
      const definition = QUEST_RULES[kind]
      const rule = definition[period]
      const count = progress.counts[kind]
      const row = element('div', 'quest-row')
      const detail = element('div', 'quest-detail')
      detail.append(createRewardProgress(definition.label, count, rule.target, `${period} ${definition.label}`))
      row.append(createRaceIcon(questIcons[kind], 'quest-kind-icon'), detail, rewardControl(progress, period, kind, claim))
      section.append(row)
    }
    if (!(complete === 5 && bonusReady)) section.append(bonus)
    periods.append(section)
  }
  setPeriod(active)
  questView.append(periods, element('p', 'quest-reset quest-expiry', 'Unclaimed rewards expire at reset.'))
  if (snapshot.readOnly) {
    for (const control of frame.overlay.querySelectorAll<HTMLButtonElement>('[data-reward-state="ready"], [data-action="claim-all-quests"]')) control.disabled = true
  }
  return frame.overlay
}
