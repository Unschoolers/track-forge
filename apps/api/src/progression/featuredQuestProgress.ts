import type { ArcadeQuestEvidence } from '../../../../src/domain/progression/featuredQuests.js'
import type { SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { advanceQuests } from '../../../../src/domain/progression/quests.js'
import { eligibleSeason } from '../billing/season.js'
import { resolveAccountKind } from '../auth/identityStore.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { advanceForgePass, enrollForgePass, refreshProgress, type PlayerProgress } from './progress.js'
import { changeProgress, currentQuestSeason } from './repository.js'

export async function verifiedQuestSeason(config: ApiConfig, owner: string, now: number) {
  const season = await currentQuestSeason(config, now)
  if (!season || await resolveAccountKind(config, owner) !== 'registered') return
  return eligibleSeason(config, owner, season)
}

/** Commit a fourth daily objective and its pass milestone in the same player write. */
export function creditQuestDay(before: PlayerProgress, next: PlayerProgress, now: number, season?: SeasonDefinition) {
  return season && before.ledger.daily !== next.ledger.daily ? advanceForgePass(next, now, season) : next
}

export function applyArcadeQuest(current: PlayerProgress, now: number, evidence: ArcadeQuestEvidence): PlayerProgress {
  if (!evidence.medal) return current
  const refreshed = refreshProgress(current, now)
  const ledger = advanceQuests(refreshed.ledger, now, { kind: 'arcade', evidence })
  return ledger === refreshed.ledger ? refreshed : { ...refreshed, ledger }
}

/** A medal is a set membership, so concurrent submissions and retries cannot stack it. */
export async function recordArcadeQuest(config: ApiConfig, owner: string, evidence: ArcadeQuestEvidence, now: number): Promise<void> {
  if (!evidence.medal) return
  const season = await verifiedQuestSeason(config, owner, now)
  await changeProgress(config, owner, current => {
    const next = applyArcadeQuest(current, now, evidence)
    if (season && current.ledger.daily === next.ledger.daily && current.ledger.weekly !== next.ledger.weekly &&
        next.ledger.weekly.featured?.medals?.includes(evidence.kind)) {
      return enrollForgePass(next, now, season)
    }
    return creditQuestDay(current, next, now, season)
  }, undefined, now)
}
