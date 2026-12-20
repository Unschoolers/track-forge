import type { AppSnapshot } from '@/application/appState'
import type { CarId } from '@/domain/model'
import { isWeeklyCupId, weeklyCup, weeklyCupId } from '@/domain/race/cupLeaderboard'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'

export interface HomeCupTheme {
  readonly car?: CarId
  readonly subtitle: string
  readonly endsAt?: number
}

/** Only show deadlines from an active manifest or the offline bundled calendar. */
export function homeCupTheme(state: AppSnapshot, now: number): HomeCupTheme {
  const menu = state.weeklyCupMenu
  if (menu?.status === 'ready') {
    const configuration = menu.configuration
    const window = configuration.effectiveWindow ?? configuration.snapshot
    if (now >= window.startsAt && now < window.endsAt) {
      return { car: configuration.snapshot.car, subtitle: cupDisplayTitle(configuration), endsAt: window.endsAt }
    }
  }
  const week = weeklyCupId(now)
  if (state.quests?.source === 'cloud') {
    const car = state.quests.ledger.weekly.id === week ? state.quests.featuredPaintCar : undefined
    return car ? { car, subtitle: 'Weekly prizes' } : { subtitle: 'Weekly prizes' }
  }
  if (!isWeeklyCupId(week)) return { subtitle: 'Weekly prizes' }
  const cup = weeklyCup(week)
  if (menu) return { car: cup.car, subtitle: cup.title }
  return { car: cup.car, subtitle: cup.title, endsAt: cup.endsAt }
}

/** Format whole remaining units, hiding expired or invalid deadlines. */
export function formatCupTimeLeft(endsAt: number, now: number): string | undefined {
  const remaining = endsAt - now
  if (!Number.isFinite(remaining) || remaining <= 0) return undefined
  const minutes = Math.floor(remaining / 60_000)
  if (minutes < 1) return '<1m left'
  const hours = Math.floor(minutes / 60)
  if (hours < 1) return `${minutes}m left`
  const days = Math.floor(hours / 24)
  if (days < 1) return `${hours}h ${minutes % 60}m left`
  return `${days}d ${hours % 24}h left`
}
