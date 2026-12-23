import { ghostRaceOutcome } from '@/application/race/ghostRaceOutcome'
import type { RacerCardAward } from '@/domain/progression/racerCards'
import { featuredPaintCar, paintTotal, selectCarPaint, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { LiveEventProgress } from '@/domain/progression/liveChallenge'
import type { CarId } from '@/domain/model'
import { advanceQuests, claimQuestReward, newQuestLedger, refreshQuestLedger, rewardCans, type QuestClaim, type QuestEvent, type QuestLedger, type QuestKind } from '@/domain/progression/quests'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { AccountKind } from './accountKind'
import type { GhostOrigin, RaceResult } from '@/application/race/raceSessionTypes'

export interface QuestStore {
  load(): QuestLedger | null
  save(ledger: QuestLedger): boolean
}

export interface QuestSnapshot {
  readonly backgroundAwards?: readonly import('@/domain/progression/seasonBackground').SeasonBackgroundAward[]
  readonly selectedBackgroundSeasonId?: string | null
  readonly forgePass?: import('@/domain/progression/forgePass').ForgeProgress
  readonly seasonPasses?: readonly import('@/domain/progression/seasonProgress').SeasonPass[]
  readonly currentSeason?: import('@/domain/progression/seasonDefinition').SeasonDefinition
  readonly ledger: QuestLedger
  readonly shop?: import('@/domain/progression/shopWallet').ShopWallet
  readonly error: string | null
  readonly featuredPaintCar?: CarId | null
  readonly source?: 'cloud'
  readonly accountKind?: AccountKind
  readonly weeklyCup?: WeeklyCupConfiguration
  readonly readOnly?: boolean
  readonly unavailable?: boolean
  readonly racerCards?: readonly RacerCardAward[]
  readonly avatarRewards?: readonly import('@/domain/progression/seasonalFeature').AvatarReward[]
  readonly studioSkins?: import('@/domain/progression/vehicleOwnership').StudioSkinOwnership
  readonly vintageSkin?: import('@/domain/progression/vehicleSkins').VintageSkinState
  readonly monsterTruckSkin?: import('@/domain/progression/vehicleSkins').VehicleSkinState
  readonly sleighSkin?: import('@/domain/progression/vehicleSkins').VehicleSkinState
  readonly ownedOutfits?: readonly string[]
  readonly profileAvatarId?: string | null
  readonly equippedOutfits?: import('@/domain/progression/outfits').OutfitSelection
  readonly liveEvents?: readonly LiveEventProgress[]
  readonly eventsLoading?: boolean
  readonly eventsError?: string | null
  readonly liveEventRedemption?: { readonly eventId: string; readonly color: PaintColor; readonly count: number }
}

/** Null means the server has not confirmed current odds; never substitute a bundled forecast. */
export function questFeaturedPaintCar(snapshot: QuestSnapshot): CarId | null {
  return snapshot.featuredPaintCar === undefined ? featuredPaintCar(snapshot.ledger.weekly.id) : snapshot.featuredPaintCar
}

/** Only real finishes qualify; a solo ghost/time trial is not a competitive win. */
export function questEventForRace(result: RaceResult, car?: CarId, ghostOrigin?: GhostOrigin): QuestEvent | null {
  if (result.practiceOnly || result.outcome !== 'finished' || result.playerTime === null ||
      !Number.isFinite(result.playerTime) || result.playerTime <= 0 || result.mode === 'boost-practice') return null
  const activities: Exclude<QuestKind, 'build'>[] = ['finish']
  if ((result.mode ?? 'normal') === 'normal' && result.playerPlace === 1 &&
      result.standings.some(driver => !driver.player)) activities.push('win')
  const ghostOutcome = result.mode === 'ghost' ? ghostRaceOutcome(result) : undefined
  if (result.mode === 'nearby' || (ghostOrigin === 'friend' && ghostOutcome !== undefined)) activities.push('multiplayer')
  if (ghostOutcome === 'won') activities.push('ghost')
  return { kind: 'race', activities, ...(car ? { car } : {}) }
}

/** Use finalized peer standings, never the solo result's placeholder placement.
 * A disconnected field alone is not a competitive victory. */
export function isNearbyQuestWin(standings: readonly {
  readonly local: boolean
  readonly time: number | null | undefined
  readonly left: boolean
}[]): boolean {
  if (standings.some(driver => driver.time === undefined && !driver.left)) return false
  const local = standings.find(driver => driver.local)
  if (!local || typeof local.time !== 'number' || !Number.isFinite(local.time) || local.time <= 0) return false
  const time = local.time
  const opponents = standings.filter(driver => !driver.local && typeof driver.time === 'number' &&
    Number.isFinite(driver.time) && driver.time > 0)
  return opponents.length > 0 && opponents.every(driver => typeof driver.time === 'number' && driver.time > time)
}

/** Progress and balance commit together. Never award against an unreadable ledger. */
export class QuestService {
  private ledger: QuestLedger | null = null
  private error: string | null = null
  private loaded = false

  constructor(private readonly store: QuestStore, private readonly random: () => number = Math.random) {}

  private load(now: number): QuestLedger {
    if (!this.loaded) {
      try {
        this.ledger = this.store.load() ?? newQuestLedger(now)
        this.loaded = true
        this.error = null
      } catch (error: unknown) {
        console.error('Quest ledger could not be loaded.', error)
        this.error = 'Quest progress is unavailable. Your saved data has not been replaced.'
      }
    }
    return this.ledger ?? newQuestLedger(now)
  }

  snapshot(now: number): QuestSnapshot {
    return { ledger: refreshQuestLedger(this.load(now), now), error: this.error }
  }

  paint(now: number, car: CarId, choice: PaintChoice): void {
    const current = this.load(now)
    if (!this.loaded) return
    const selected = selectCarPaint(current.paintGarage, current.inventory, car, choice)
    if (!selected) {
      this.error = 'Not enough matching paint cans or this color is not available for this car.'
      return
    }
    const next = { ...current, inventory: selected.inventory, balance: paintTotal(selected.inventory), paintGarage: selected.garage }
    if (!this.store.save(next)) {
      this.error = 'Paint selection could not be saved. Your cans have not been spent.'
      return
    }
    this.ledger = next
    this.error = null
  }

  claim(now: number, request: QuestClaim): number {
    const current = this.load(now)
    if (!this.loaded) return 0
    if (current.balance > Number.MAX_SAFE_INTEGER - rewardCans(request.period, request.reward)) {
      this.error = 'Paint inventory limit reached.'
      return 0
    }
    const next = claimQuestReward(current, now, request, this.random)
    const earned = next.balance - current.balance
    if (earned <= 0) return 0
    if (!this.store.save(next)) {
      this.error = 'Reward could not be redeemed. Tap the spray can to retry.'
      return 0
    }
    this.ledger = next
    this.error = null
    return earned
  }

  record(now: number, event: QuestEvent): void {
    const current = this.load(now)
    if (!this.loaded) return
    const next = advanceQuests(current, now, event)
    if (next === current) return
    if (!this.store.save(next)) {
      this.error = 'Quest progress could not be saved. This activity was not credited.'
      return
    }
    this.ledger = next
    this.error = null
  }
}
