import { ARCADE_KINDS, type ArcadeKind } from '@/domain/playground/arcade'
import { dailyArcadeGame, dailyDriftGoal, ARCADE_COIN_PERCENT, ARCADE_FUSE_SECONDS } from '@/domain/progression/featuredQuests'
import { QUEST_RULES, type QuestObjective, type QuestPeriod, type QuestProgress } from '@/domain/progression/quests'
import { GAMES } from '@/ui/playground/catalog'
import { element } from '@/ui/dom'

const arcadeGoals: Record<ArcadeKind, string> = {
  'coin-rush': `Collect ${ARCADE_COIN_PERCENT}% of the coins`,
  'time-bomb': `Defuse with ${ARCADE_FUSE_SECONDS} s left`,
  'precision-jump': 'Land on the target',
}

function driftGoal(day: number) {
  const { goal, car } = dailyDriftGoal(day)
  switch (goal) {
    case 'clean': return 'Stay inside the cones without recovery'
    case 'best': return 'Beat your verified score in the same car'
    case 'car': return `Score with ${car.toUpperCase()}`
    case 'skill': return 'Bank a 2× combo. On Slide tracks, drift across the line.'
  }
}

export function questLabel(kind: QuestObjective, period: QuestPeriod, day: number): string {
  if (period === 'daily' && kind === 'drift') return 'Daily Drift'
  if (period === 'daily' && kind === 'arcade') return GAMES[dailyArcadeGame(day)].name
  return QUEST_RULES[kind].label
}

export function appendFeaturedGoal(detail: HTMLElement, kind: QuestObjective, period: QuestPeriod, progress: QuestProgress) {
  const hint = (text: string) => detail.append(element('span', 'quest-reset', text))
  if (kind === 'drift') {
    if (period === 'daily') hint(driftGoal(progress.id))
    else {
      hint('Bank 2×, 2.5× or 3× for 1, 2 or 3 pts. Best per chain.')
      hint('Slide tracks · Drift across the line for 1 pt.')
    }
  }
  if (kind !== 'arcade') return
  if (period === 'daily') return hint(arcadeGoals[dailyArcadeGame(progress.id)])
  for (const game of ARCADE_KINDS) {
    const earned = progress.featured?.medals?.includes(game)
    const medal = element('span', 'quest-reset', `${GAMES[game].name} · ${earned ? '✓ Medal earned' : arcadeGoals[game]}`)
    if (earned) medal.classList.add('quest-medal-earned')
    detail.append(medal)
  }
}
