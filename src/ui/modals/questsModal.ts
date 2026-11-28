import { PAINT_IDS, PAINT_COLORS } from '@/domain/progression/carPaint'
import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import type { QuestSnapshot } from '@/application/progression/questService'
import { claimableRewards, completedQuests, isRewardComplete, pendingQuestRewards, rewardCans, QUEST_KINDS, QUEST_RULES, type QuestClaim, type QuestPeriod, type QuestProgress, type QuestReward } from '@/domain/progression/quests'
import { button, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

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
  control.append(createSprayCanIcon(), element('span', 'quest-reward-count', claimed ? '✓' : `+${cans}`))
  if (ready) {
    control.setAttribute('aria-label', `Redeem ${cans} paint ${cans === 1 ? 'can' : 'cans'} — ${period} ${label}`)
    control.append(element('span', 'quest-reward-caption', 'Redeem'))
  } else {
    control.append(element('span', 'quest-reward-caption', claimed ? 'Redeemed' : 'Locked'))
  }
  return control
}

export function createQuestsModal(snapshot: QuestSnapshot, close: () => void, claim: (request: QuestClaim) => void,
  selected?: QuestPeriod, select?: (period: QuestPeriod) => void): HTMLElement {
  const { ledger, error } = snapshot
  const pending = pendingQuestRewards(ledger)
  const frame = createModalFrame('Quests', `${ledger.balance} spray paint ${ledger.balance === 1 ? 'can' : 'cans'}`, close, 'quests-modal')
  frame.overlay.dataset.modal = 'quests'
  const available = (period: QuestPeriod) => claimableRewards(ledger[period], period)
  let active = selected ?? (available('daily').length === 0 && available('weekly').length > 0 ? 'weekly' : 'daily')
  const readyCans = (['daily', 'weekly'] as const).reduce((sum, period) =>
    sum + available(period).reduce((total, reward) => total + rewardCans(period, reward), 0), 0)
  const wallet = element('div', 'quest-wallet')
  const walletIcon = createSprayCanIcon()
  const walletDetails = element('div', 'quest-wallet-details')
  walletDetails.append(element('span', 'quest-reset', 'PAINT WALLET'), element('strong', 'quest-wallet-balance', String(ledger.balance)))
  const readyDetails = element('div', 'quest-wallet-ready')
  readyDetails.append(element('strong', 'quest-ready-amount', readyCans ? `+${readyCans}` : '0'),
    element('span', 'quest-reset', readyCans ? 'CANS TO REDEEM' : 'CANS READY'))
  wallet.append(walletIcon, walletDetails, readyDetails)
  const intro = element('p', 'quest-intro', pending ? `${pending} reward${pending === 1 ? '' : 's'} ready · Tap a spray can to reveal random colors.` : 'Complete quests, then tap a spray can to redeem.')
  intro.setAttribute('role', 'status')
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
    const label = period === 'daily' ? 'Daily' : 'Weekly'
    tab.append(element('span', undefined, label))
    const ready = available(period).length
    if (ready) tab.append(element('span', 'quest-tab-ready', String(ready)))
    tab.setAttribute('aria-label', ready ? `${label}, ${ready} rewards ready` : label)
    tabs.append(tab)
    tabButtons.set(period, tab)
  }
  const inventory = element('details', 'quest-inventory')
  inventory.append(element('summary', undefined, 'Paint collection · 16 colors'))
  const grid = element('div', 'quest-inventory-grid')
  for (const color of PAINT_IDS) {
    const item = element('div', 'quest-inventory-item')
    item.append(createSprayCanIcon(color), element('span', undefined, PAINT_COLORS[color].label),
      element('strong', undefined, String(ledger.inventory[color])))
    grid.append(item)
  }
  inventory.append(grid)
  frame.body.append(wallet, intro, inventory, tabs)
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
    heading.append(element('h3', 'quest-period-title', period === 'daily' ? 'Daily quests' : 'Weekly quests'),
      element('span', 'quest-period-count', `${complete}/5`))
    const resetAt = new Date((progress.id + (period === 'daily' ? 1 : 7)) * 86_400_000)
    const reset = element('p', 'quest-reset', `Resets ${new Intl.DateTimeFormat(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(resetAt)}`)
    reset.title = resetAt.toISOString()
    section.append(heading, reset)
    for (const kind of QUEST_KINDS) {
      const definition = QUEST_RULES[kind]
      const rule = definition[period]
      const count = progress.counts[kind]
      const row = element('div', 'quest-row')
      const detail = element('div', 'quest-detail')
      detail.append(element('span', 'quest-label', definition.label))
      const meter = element('div', 'quest-meter')
      const bar = element('progress', 'quest-progress')
      bar.max = rule.target
      bar.value = count
      bar.setAttribute('aria-label', `${period} ${definition.label}`)
      meter.append(bar, element('span', 'quest-count', `${count}/${rule.target}`))
      detail.append(meter)
      row.append(detail, rewardControl(progress, period, kind, claim))
      section.append(row)
    }
    const bonus = element('div', 'quest-row quest-bonus')
    const details = element('div', 'quest-detail')
    details.append(element('strong', 'quest-label', 'Completion bonus'), element('span', 'quest-reset', `Complete all five · ${complete}/5`))
    bonus.append(details, rewardControl(progress, period, 'bonus', claim))
    section.append(bonus)
    periods.append(section)
  }
  setPeriod(active)
  frame.body.append(periods, element('p', 'quest-reset quest-expiry', 'Unclaimed rewards expire at reset.'))
  return frame.overlay
}
