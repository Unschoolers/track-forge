import type { CupTiming } from './cupTiming.js'
import { decodeMixedCupCalibration, type MixedCupCalibration, isScoredCup, validCupCalibration, type ScoredCup } from './mixedCup.js'
import { decodeRacerRef, type RacerRef } from '../contentStudio/racers.js'
import { decodeCupRoundSettings, validWeeklyCupLineup } from './cupRoundSettings.js'
import { isCarId, type CarId } from '../carId.js'
import { podiumOutfit } from '../progression/outfits.js'
import { isWeeklyCupId, type weeklyCup } from './cupLeaderboard.js'
import { validCupReward, type CupReward } from './weeklyEvents.js'

export const CUP_VERIFIED_CLIENT_CONTRACT = 2
export const CUP_LINEUP_CLIENT_CONTRACT = 2
export const CUP_DRIFT_CONDITIONS_CLIENT_CONTRACT = 1
export const CUP_MIXED_CLIENT_CONTRACT = 1
export const CUP_TUNED_CLIENT_CONTRACT = 1
/** Protocol 1 clients reject a larger remainingSessions hint. */
export const LEGACY_CUP_SESSION_LIMIT = 48
export const MAX_VERIFIED_CUP_STARTS = 10
export const MAX_VERIFIED_CUP_RESTARTS = 5
export const VERIFIED_CUP_SCORING = 'verified-v1' as const
export const TUNED_CUP_SCORING = 'verified-tuned-v1' as const
/** Freeze the garage mapping as well as the Cup's scoring contract. */
export const TUNED_CUP_TUNING_REVISION = 'garage-v5' as const
export type VerifiedCupScoring = typeof VERIFIED_CUP_SCORING | typeof TUNED_CUP_SCORING | ScoredCup
/** Absence is the historical client-submitted scoring contract. */
export type CupSnapshot = ReturnType<typeof weeklyCup> & { readonly scoring?: VerifiedCupScoring; readonly timing?: CupTiming; readonly calibration?: MixedCupCalibration }
function isRaceTimeScoring(value: unknown): value is typeof VERIFIED_CUP_SCORING | typeof TUNED_CUP_SCORING {
  return value === VERIFIED_CUP_SCORING || value === TUNED_CUP_SCORING
}
function validVerifiedScoring(value: unknown): value is VerifiedCupScoring {
  return isRaceTimeScoring(value) || isScoredCup(value)
}
export function isVerifiedCup(snapshot: CupSnapshot | undefined): boolean {
  return validVerifiedScoring(snapshot?.scoring)
}
export function cupAllowsTuning(snapshot: CupSnapshot | undefined): boolean {
  return snapshot?.scoring === TUNED_CUP_SCORING
}
export const CUP_SNAPSHOT_VERSION = 1
const DAY_MS = 86_400_000

export interface CupEffectiveWindow { readonly startsAt: number; readonly endsAt: number }

export interface WeeklyCupConfiguration {
  readonly schemaVersion: typeof CUP_SNAPSHOT_VERSION
  readonly revision: string
  readonly source: 'bundled' | 'published'
  /** Published prize presentation, independent of the immutable race rules. */
  readonly racerReward?: RacerRef
  readonly snapshot: CupSnapshot
  readonly effectiveWindow?: CupEffectiveWindow
  readonly calendarAdjusted?: true
  /** Presentation only; the immutable snapshot and its revision are unchanged. */
  readonly displayTitle?: string
  /** Optional scheduled prize correction; null removes the snapshot's prize. */
  readonly rewardOverride?: CupReward | null
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function validCupDisplayTitle(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 80 &&
    value === value.trim() && [...value].every(character => character.charCodeAt(0) >= 32 && character.charCodeAt(0) !== 127)
}
export function cupDisplayTitle(configuration: Pick<WeeklyCupConfiguration, 'snapshot' | 'displayTitle'>): string {
  return configuration.displayTitle ?? configuration.snapshot.title
}

/** Unlike an absent override, null explicitly removes the special prize. */
export function validCupRewardOverride(value: unknown, car: CarId): value is CupReward | null {
  return value === null || validCupReward(value, car)
}

export function cupExtraReward(configuration: Pick<WeeklyCupConfiguration, 'snapshot' | 'rewardOverride'>): CupReward | undefined {
  return configuration.rewardOverride === undefined ? configuration.snapshot.extraReward : configuration.rewardOverride ?? undefined
}

function validSpecial(value: unknown): value is string | null {
  return value === null || (typeof value === 'string' && value.length <= 64 && /^[a-z0-9-]+$/.test(value))
}

/** Validate the wire format without consulting the local calendar. Never
 * silently replace remote settings with a locally generated Cup. */
function decodeSnapshotIdentity(value: Record<string, unknown>) {
  const { week, trackIds, car, special, title } = value
  if (!isWeeklyCupId(week) || !validWeeklyCupLineup(trackIds, value.roundSettings) || !isCarId(car) || !validSpecial(special) ||
      typeof title !== 'string' || !title.trim() || title.length > 80) return undefined
  const startsAt = week * DAY_MS
  const endsAt = (week + 7) * DAY_MS
  if (value.startsAt !== startsAt || value.endsAt !== endsAt) return undefined
  const reward = `${car}:world-cup-racer`
  const podiumReward = podiumOutfit(car)
  if (value.reward !== reward || value.podiumReward !== podiumReward) return undefined
  return { week, trackIds: [...trackIds], car, special, title, startsAt, endsAt, reward, podiumReward }
}

function decodeCompetitiveRules(value: Record<string, unknown>, count: number): Pick<CupSnapshot, 'scoring' | 'calibration' | 'timing'> | undefined {
  const { scoring, timing } = value
  if (timing !== undefined) {
    if (timing !== 'microseconds' || value.calibration !== undefined) return
    if (!isRaceTimeScoring(scoring)) return
    return { scoring, timing }
  }
  if (isScoredCup(scoring)) {
    const calibration = decodeMixedCupCalibration(value.calibration)
    if (!calibration || !validCupCalibration(scoring, calibration, decodeCupRoundSettings(value.roundSettings, count))) return
    return { scoring, calibration }
  }
  if (value.calibration !== undefined || (scoring !== undefined && !validVerifiedScoring(scoring))) return
  return scoring === undefined ? {} : { scoring }
}

export function decodeCupSnapshot(value: unknown): CupSnapshot | undefined {
  if (!object(value)) return undefined
  const identity = decodeSnapshotIdentity(value)
  if (!identity) return undefined
  const { extraReward } = value
  const rules = decodeCompetitiveRules(value, identity.trackIds.length)
  if (!rules) return undefined
  if (extraReward !== undefined && !validCupReward(extraReward, identity.car)) return undefined
  const roundSettings = decodeCupRoundSettings(value.roundSettings, identity.trackIds.length)
  return { ...identity,
    ...(roundSettings ? { roundSettings } : {}),
    ...rules,
    extraReward: extraReward === undefined ? undefined : { skinId: extraReward.skinId, topRank: extraReward.topRank } }
}

function decodeEffectiveWindow(value: unknown, snapshot: CupSnapshot, adjusted: boolean): CupEffectiveWindow | undefined {
  if (!object(value) || typeof value.startsAt !== 'number' || typeof value.endsAt !== 'number' ||
      !Number.isSafeInteger(value.startsAt) || !Number.isSafeInteger(value.endsAt) ||
      value.endsAt <= value.startsAt) return
  if (adjusted) {
    if (value.startsAt <= 0 || value.startsAt > snapshot.startsAt || value.endsAt > snapshot.endsAt ||
        value.endsAt - value.startsAt > 14 * DAY_MS) return
  } else if (value.startsAt <= snapshot.startsAt - 7 * DAY_MS || value.startsAt > snapshot.startsAt ||
      value.endsAt <= snapshot.startsAt || value.endsAt > snapshot.endsAt) return
  return { startsAt: value.startsAt, endsAt: value.endsAt }
}

function decodeConfigurationSnapshot(value: Record<string, unknown>): CupSnapshot | undefined {
  const snapshot = decodeCupSnapshot(value.snapshot)
  return isVerifiedCup(snapshot) && value.source !== 'published' ? undefined : snapshot
}

function decodeConfigurationPresentation(value: Record<string, unknown>, snapshot: CupSnapshot): Pick<WeeklyCupConfiguration, 'displayTitle' | 'rewardOverride' | 'racerReward'> | undefined {
  const { displayTitle, rewardOverride } = value
  if (displayTitle !== undefined && !validCupDisplayTitle(displayTitle)) return undefined
  if (rewardOverride !== undefined && (value.source !== 'published' || !validCupRewardOverride(rewardOverride, snapshot.car))) return undefined
  if (value.racerReward !== undefined && value.source !== 'published') return undefined
  let racerReward: RacerRef | undefined
  try { racerReward = value.racerReward === undefined ? undefined : decodeRacerRef(value.racerReward) }
  catch { return undefined }
  return {
    ...(racerReward ? { racerReward } : {}),
    ...(displayTitle === undefined ? {} : { displayTitle }),
    ...(rewardOverride === undefined ? {} : {
      rewardOverride: rewardOverride === null ? null : { skinId: rewardOverride.skinId, topRank: rewardOverride.topRank },
    }),
  }
}

export function decodeWeeklyCupConfiguration(value: unknown): WeeklyCupConfiguration | undefined {
  if (!object(value) || value.schemaVersion !== CUP_SNAPSHOT_VERSION ||
      typeof value.revision !== 'string' || !/^[a-f0-9]{64}$/.test(value.revision) ||
      (value.source !== 'bundled' && value.source !== 'published')) return undefined
  const snapshot = decodeConfigurationSnapshot(value)
  if (!snapshot) return undefined
  if (value.calendarAdjusted !== undefined && (value.calendarAdjusted !== true || value.effectiveWindow === undefined)) return
  const effectiveWindow = value.effectiveWindow === undefined ? undefined : decodeEffectiveWindow(value.effectiveWindow, snapshot, value.calendarAdjusted === true)
  if (value.effectiveWindow !== undefined && !effectiveWindow) return undefined
  const presentation = decodeConfigurationPresentation(value, snapshot)
  if (!presentation) return undefined
  return { schemaVersion: CUP_SNAPSHOT_VERSION, revision: value.revision, source: value.source, snapshot,
    ...(effectiveWindow ? { effectiveWindow } : {}), ...(value.calendarAdjusted === true ? { calendarAdjusted: true as const } : {}), ...presentation }
}

/** Canonical bytes used by the server to identify an exact ruleset.
 * Preserve field order and the null representation of absent rewards. */
export function cupSnapshotRevisionPayload(cup: CupSnapshot): string {
  const extra = cup.extraReward
  const legacy = [CUP_SNAPSHOT_VERSION, cup.week, cup.trackIds, cup.car, cup.special, cup.title,
    extra ? [extra.skinId, extra.topRank] : null, cup.reward, cup.podiumReward, cup.startsAt, cup.endsAt]
  const settings = cup.roundSettings?.map(round => [round.laps, round.lighting, round.weather])
  // Distinct tagged domain; absent settings and legacy array bytes stay exact.
  if (isScoredCup(cup.scoring)) {
    const reference = decodeMixedCupCalibration(cup.calibration)
    if (!reference || !validCupCalibration(cup.scoring, reference, cup.roundSettings)) throw new Error('Missing Cup calibration.')
    if ('rounds' in reference) return JSON.stringify([...legacy, ['scoring', cup.scoring, settings, reference.rounds]])
    return JSON.stringify([...legacy, ['scoring', cup.scoring, settings, reference.raceMicros, reference.driftPoints, reference.driftSeconds]])
  }
  if (cup.timing) return JSON.stringify([...legacy, ['scoring', cup.scoring, settings ?? null, cup.timing]])
  if (isVerifiedCup(cup)) return JSON.stringify([...legacy, ['scoring', cup.scoring, settings ?? null]])
  return JSON.stringify(settings ? [...legacy, settings] : legacy)
}
