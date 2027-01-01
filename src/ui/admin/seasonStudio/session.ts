import { dailyArcadeGame, dailyDriftGoal } from '@/domain/progression/featuredQuests'
import { PASS_NAME } from '@/domain/gameBrand'
import type { CarId } from '@/domain/carId'
import { addRandomCans, createPaintInventory, featuredPaintCar, paintRewardSummary, paintTotal, type PaintColor, type PaintInventory } from '@/domain/progression/carPaint'
import { advanceForgeCupProgress, advanceForgeProgress, forgeLevel, forgeSpinSourceId, isForgeActive, isForgeSpin, type ForgeProgress, type ForgeSpin } from '@/domain/progression/forgePass'
import {
  advanceQuests, claimQuestReward, newQuestLedger, periodIds, QUEST_OBJECTIVES, QUEST_RULES,
  refreshQuestLedger, type QuestClaim, type QuestObjective, type QuestLedger,
} from '@/domain/progression/quests'

import type { CupWindow } from './library'
import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'

const DAY_MS = 86_400_000

function drawCan(before: PaintInventory, featured: CarId, random: () => number) {
  const inventory = addRandomCans(before, 1, random, featured)
  const [can] = paintRewardSummary(before, inventory)
  if (can?.count !== 1) throw new Error('Missing preview paint can.')
  return { color: can.color, inventory }
}

export function drawPreviewPaint(featured: CarId, random: () => number = Math.random): PaintColor {
  return drawCan(createPaintInventory(), featured, random).color
}

/** A disposable rehearsal. Only this instance owns the clock, quest ledger and spin receipts. */
export class SeasonSession {
  private clock: number
  private quests: QuestLedger
  private pass: ForgeProgress | undefined

  constructor(private readonly random: () => number = Math.random, readonly season: SeasonDefinition = winterSeason,
    private readonly windows: readonly CupWindow[] = []) {
    this.clock = season.startsAt
    this.quests = newQuestLedger(this.clock)
  }

  get calendarDays() { return periodIds(this.season.endsAt - 1).daily - periodIds(this.season.startsAt).daily + 1 }

  get now() { return this.clock }
  get ended() { return !isForgeActive(this.now, this.season) }
  get day() { return periodIds(Math.min(this.now, this.season.endsAt - 1)).daily - periodIds(this.season.startsAt).daily + 1 }
  get ledger(): QuestLedger { return this.quests }
  get progress() { return this.pass }
  /** A Cup keeps its roster ID even when its effective start is moved. */
  get cupWeek() {
    const selected = this.windows.find(item => item.startsAt <= this.now && this.now < item.endsAt && this.season.weeks.includes(item.week))
    const index = Math.min(this.season.weeks.length - 1, Math.floor((this.now - this.season.startsAt) / (7 * DAY_MS)))
    return selected?.week ?? this.season.weeks[index] ?? this.quests.weekly.id
  }
  get featured() { return featuredPaintCar(this.cupWeek) }
  get canCompleteCup() {
    return !this.ended && forgeLevel(this.pass) < this.season.levels && !this.pass?.cups?.includes(this.cupWeek)
  }

  completeCup() {
    this.pass = advanceForgeCupProgress(this.pass, this.cupWeek, this.now, this.season)
  }

  completeTask(kind: QuestObjective) {
    if (this.ended) return
    const { daily } = this.quests
    if (kind === 'arcade') {
      this.quests = advanceQuests(this.quests, this.now, { kind, evidence: { kind: dailyArcadeGame(daily.id), medal: true } })
    } else if (kind === 'drift') {
      this.quests = advanceQuests(this.quests, this.now, { kind, car: dailyDriftGoal(daily.id).car,
        evidence: { clean: true, skill: true, hunterPoints: 1 }, improved: true })
    } else for (let i = daily.counts[kind]; i < QUEST_RULES[kind].daily.target; i++) {
      this.quests = advanceQuests(this.quests, this.now, kind === 'build'
        ? { kind, trackId: `preview-${daily.id}-${i}` }
        : { kind: 'race', activities: [kind] })
    }
    this.pass = advanceForgeProgress(this.pass, this.quests.daily, this.now, this.season)
  }

  completeDay() {
    for (const kind of QUEST_OBJECTIVES) this.completeTask(kind)
  }

  nextDay() {
    if (this.ended) return
    this.clock = Math.min((periodIds(this.clock).daily + 1) * DAY_MS, this.season.endsAt)
    this.quests = refreshQuestLedger(this.quests, this.now)
  }

  jump(level: number) {
    if (!Number.isInteger(level) || level < 0 || level > this.season.levels) throw new RangeError(`Unknown ${PASS_NAME} level.`)
    this.reset()
    while (!this.ended && forgeLevel(this.pass) < level) {
      this.completeDay()
      if (level > this.calendarDays && forgeLevel(this.pass) < level && this.canCompleteCup) this.completeCup()
      if (forgeLevel(this.pass) < level) this.nextDay()
    }
  }

  reset() {
    this.clock = this.season.startsAt
    this.quests = newQuestLedger(this.now)
    this.pass = undefined
  }

  claim(claim: QuestClaim) {
    this.quests = claimQuestReward(this.quests, this.now, claim, this.random, this.featured)
  }

  spin(spin: ForgeSpin): PaintColor {
    if (!isForgeSpin(spin, this.season) || !this.pass || spin.day > forgeLevel(this.pass)) throw new Error('Spin unavailable in this preview.')
    const source = forgeSpinSourceId(spin)
    const receipt = this.pass.spins.find(item => forgeSpinSourceId(item) === source)
    if (receipt) return receipt.color

    const { color, inventory } = drawCan(this.quests.inventory, this.featured, this.random)
    this.quests = { ...this.quests, inventory, balance: paintTotal(inventory) }
    this.pass = { ...this.pass, spins: [...this.pass.spins, { ...spin, color }] }
    return color
  }
}
