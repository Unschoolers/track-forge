import { forgeSpinCount, isForgeActive, type ForgeProgress } from '@/domain/progression/forgePass'
import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import type { QuestSnapshot } from './questService'

export interface PlayerSeasonPass {
  readonly season: SeasonDefinition
  readonly progress: ForgeProgress | undefined
}

export function playerSeasonPasses(quests: QuestSnapshot | undefined, now: number): PlayerSeasonPass[] {
  const options: PlayerSeasonPass[] = (quests?.seasonPasses ?? []).map(({ season, progress }) => ({ season, progress }))
  const current = quests?.currentSeason
  if (current && !options.some(option => option.season.id === current.id)) {
    options.push({ season: current, progress: undefined })
  }
  if (quests?.forgePass || isForgeActive(now) || !options.length) {
    options.push({ season: winterSeason, progress: quests?.forgePass })
  }
  return options.sort((first, second) => second.season.startsAt - first.season.startsAt)
}

export function pendingSeasonSpins(option: PlayerSeasonPass): number {
  return option.progress ? Math.max(0, forgeSpinCount(option.progress, option.season.advanced, option.season)) : 0
}

export function preferredSeasonPass(options: readonly PlayerSeasonPass[], now: number): PlayerSeasonPass | undefined {
  return options.find(option => isForgeActive(now, option.season)) ??
    options.find(option => pendingSeasonSpins(option) > 0) ?? options[0]
}
