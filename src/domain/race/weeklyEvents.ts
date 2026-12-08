import type { SeasonalFeature } from '../progression/seasonalFeature.js'
import { CAR_IDS, isCarId, type CarId } from '../carId.js'
import { VEHICLE_SKINS, type VehicleSkinId } from '../progression/vehicleSkins.js'

const DAY_MS = 86_400_000
export const WEEKLY_ROTATION_FEATURE = {
  kind: 'weekly-rotation', id: 'world-cup-rotation',
  definition: { startWeek: Date.UTC(2026, 10, 30) / DAY_MS, firstCycle: ['blue', 'yellow', 'green', 'red'], cycle: CAR_IDS },
  preview: { mode: 'calendar' },
} as const satisfies SeasonalFeature<'weekly-rotation'>
export const WEEKLY_CUP_START = WEEKLY_ROTATION_FEATURE.definition.startWeek
export interface CupReward {
  readonly skinId: VehicleSkinId
  readonly topRank: number
}
/** A podium reward must be registered for the featured car and a real podium position. */
export function validCupReward(value: unknown, car: CarId | undefined): value is CupReward {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { skinId, topRank } = value as Record<string, unknown>
  return typeof skinId === 'string' && Object.hasOwn(VEHICLE_SKINS, skinId) &&
    VEHICLE_SKINS[skinId as VehicleSkinId].car === car &&
    typeof topRank === 'number' && Number.isSafeInteger(topRank) && topRank >= 1 && topRank <= 3
}

type ThreeTracks = readonly [string, string, string]
export type WeeklyEventDefinition = {
  readonly date: string
  readonly id: string
  readonly title: string
  readonly trackIds: ThreeTracks
  readonly extraReward?: CupReward
} & ({ readonly kind: 'special'; readonly car: CarId } | { readonly kind: 'standard'; readonly car?: CarId })

/** Append future events here. Never edit an active or historical week. */
export const WEEKLY_EVENT_FEATURES: readonly SeasonalFeature<'weekly-cup'>[] = [
  {
    kind: 'weekly-cup', id: 'vintage',
    definition: {
      date: '2026-12-07', id: 'vintage', kind: 'special', title: 'Vintage Cup', car: 'yellow',
      trackIds: ['official-vintage-desert-sand', 'official-vintage-rally', 'official-vintage-ghostly'],
      extraReward: { skinId: 'yellow:vintage', topRank: 3 },
    },
    preview: { mode: 'placement' },
  },
]
export const WEEKLY_EVENTS = WEEKLY_EVENT_FEATURES.map(feature => feature.definition)

// The first standard cycle was explicitly reordered; later cycles retain CAR_IDS.
const FIRST_STANDARD_CYCLE: readonly CarId[] = WEEKLY_ROTATION_FEATURE.definition.firstCycle
const STANDARD_CYCLE = WEEKLY_ROTATION_FEATURE.definition.cycle

export function compileWeeklyEvents(definitions: readonly WeeklyEventDefinition[]) {
  const entries = new Map<number, WeeklyEventDefinition>()
  const ids = new Set<string>()
  for (const event of definitions) {
    const time = Date.parse(event.date + 'T00:00:00Z')
    const week = time / DAY_MS
    if (!Number.isSafeInteger(week) || new Date(time).toISOString().slice(0, 10) !== event.date ||
        week < WEEKLY_CUP_START || (week - WEEKLY_CUP_START) % 7 !== 0) throw new Error('Cup date must be a Monday UTC: ' + event.date)
    if (!/^[a-z0-9-]+$/.test(event.id) || ids.has(event.id) || entries.has(week) || !event.title.trim())
      throw new Error('Invalid or duplicate weekly event: ' + event.id)
    if (event.trackIds.length !== 3 || new Set(event.trackIds).size !== 3 || event.trackIds.some(id => !/^official-[a-z0-9-]+$/.test(id)))
      throw new Error('Cup needs three distinct immutable tracks: ' + event.id)
    if ((event.kind !== 'special' && event.kind !== 'standard') ||
        ((event.kind === 'special' || event.car !== undefined) && !isCarId(event.car))) {
      throw new Error('Invalid featured car: ' + event.id)
    }
    if (event.extraReward && !validCupReward(event.extraReward, event.car)) {
      throw new Error('Invalid extra podium reward: ' + event.id)
    }
    ids.add(event.id)
    entries.set(week, event)
  }
  const specialWeeks = [...entries].filter(([, event]) => event.kind === 'special').map(([week]) => week)
  return {
    eventAt: (week: number) => entries.get(week),
    featuredCar(week: number): CarId {
      const override = entries.get(week)?.car
      if (override) return override
      const slot = Math.floor((week - WEEKLY_CUP_START) / 7) - specialWeeks.filter(date => date < week).length
      const index = ((slot % STANDARD_CYCLE.length) + STANDARD_CYCLE.length) % STANDARD_CYCLE.length
      const car = (slot >= 0 && slot < FIRST_STANDARD_CYCLE.length ? FIRST_STANDARD_CYCLE[slot] : STANDARD_CYCLE[index])
      if (!car) throw new Error('Invalid featured Cup week')
      return car
    },
  }
}

export const weeklyCalendar = compileWeeklyEvents(WEEKLY_EVENTS)
