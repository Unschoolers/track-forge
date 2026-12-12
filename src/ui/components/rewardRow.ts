import { createSprayCanIcon } from '@/ui/components/sprayCanIcon'
import { element } from '@/ui/dom'

export type RewardVisualState = 'locked' | 'claimable' | 'earned'

const REWARD_STATE_LABEL: Record<RewardVisualState, string> = {
  locked: 'Locked',
  claimable: 'Ready to claim',
  earned: 'Earned',
}

export function createRewardStatus(amount: number, state: RewardVisualState, label = REWARD_STATE_LABEL[state]): HTMLElement {
  const status = element('span', 'reward-status')
  status.dataset.rewardState = state
  status.append(createSprayCanIcon(),
    element('strong', 'reward-status-amount', `+${amount}`),
    element('span', 'reward-status-label', label))
  return status
}

export function createRewardProgress(label: string, value: number, target: number, ariaLabel = label): HTMLElement {
  const row = element('div', 'reward-progress-row')
  const progress = element('progress', 'reward-progress')
  progress.classList.add('quest-progress')
  progress.max = target
  progress.value = value
  progress.setAttribute('aria-label', ariaLabel)
  row.append(element('span', 'reward-progress-label', label), progress,
    element('span', 'reward-progress-count', `${value}/${target}`))
  return row
}
