import { CAR_SPECS } from '@/domain/config'
import type { QuestSnapshot } from '@/application/progression/questService'
import { canonicalOwnedOutfits, isCollectibleOutfit, outfitCar } from '@/domain/progression/outfits'
import { awardOutfit, racerCardRarity } from '@/domain/progression/racerCards'
import { VEHICLE_SKINS, VINTAGE_SKIN_ID } from '@/domain/progression/vehicleSkins'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import { racerCardWeek } from '@/ui/components/racerReveal'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'

const HISTORY_PAGE_SIZE = 25

export interface RewardHistoryRow {
  readonly id: string
  readonly title: string
  readonly detail: string
  readonly amount?: string
}

export function collectibleHistoryRows(snapshot: QuestSnapshot): RewardHistoryRow[] {
  const cards = [...(snapshot.racerCards ?? [])].sort((a, b) => b.week - a.week)
  const rows: RewardHistoryRow[] = cards.map(card => ({
    id: `card:${card.week}`,
    title: `${CAR_SPECS[card.car].name} · ${racerCardRarity(card.rank, card.entrants)} card`,
    detail: `Weekly Cup · World #${card.rank} · ${racerCardWeek(card.week)} · ${card.revealed ? 'Revealed' : 'Not revealed'}`,
  }))
  const represented = new Set(cards.map(awardOutfit))
  const owned = canonicalOwnedOutfits(snapshot.ownedOutfits ?? []).filter(isCollectibleOutfit)
  for (const avatar of snapshot.avatarRewards ?? []) {
    if (!owned.includes(avatar.outfitId) || represented.has(avatar.outfitId)) continue
    represented.add(avatar.outfitId)
    rows.push({ id: `outfit:${avatar.outfitId}`, title: `${avatar.label} · ${avatar.rarity} avatar`, detail: 'Owned · Acquisition date unavailable' })
  }
  for (const outfitId of owned) {
    if (represented.has(outfitId)) continue
    const car = outfitCar(outfitId)
    if (!car) continue
    rows.push({ id: `outfit:${outfitId}`, title: `${CAR_SPECS[car].name} · Racer outfit`, detail: `${outfitId} · Acquisition date unavailable` })
  }
  if (snapshot.vintageSkin) rows.push({ id: `skin:${VINTAGE_SKIN_ID}`, title: VEHICLE_SKINS[VINTAGE_SKIN_ID].label,
    detail: 'Vehicle skin · Owned · Acquisition date unavailable' })
  return rows
}

export function progressionHistoryRows(history: ProgressionHistory): RewardHistoryRow[] {
  const races = history.races.map(race => ({
    id: `race:${race.raceId}`,
    title: race.mode === 'ghost' ? 'Ghost race' : race.mode === 'time-trial' ? 'Time trial' : 'Career race',
    detail: [race.car ? CAR_SPECS[race.car].name : undefined,
      race.at === undefined ? 'Receipt date unavailable' : new Date(race.at).toLocaleString()].filter(Boolean).join(' · '),
    amount: `+${race.xp} XP · +${race.newStars} ${race.newStars === 1 ? 'star' : 'stars'}`,
  }))
  const cups = history.cups.map(cup => ({
    id: `cup-xp:${cup.week}`, title: 'Weekly Cup XP',
    detail: `${racerCardWeek(cup.week)} · ${cup.settled ? 'Final total' : 'Completion reward'}`,
    amount: `+${cup.xp} XP`,
  }))
  return [...races, ...cups]
}

function historyRow(row: RewardHistoryRow): HTMLElement {
  const item = createUiSurface('article', 'paint-history-row', 'dense')
  item.dataset.rewardId = row.id
  const heading = element('div', 'paint-history-row-heading')
  heading.append(element('strong', undefined, row.title))
  if (row.amount !== undefined) heading.append(element('strong', 'paint-history-credit', row.amount))
  item.append(heading, element('p', 'modal-subtitle', row.detail))
  return item
}

/** Render bounded DOM pages from an already-authoritative snapshot. */
export function createHistoryGroup(rows: readonly RewardHistoryRow[], empty: string, action: string): HTMLElement {
  const root = element('div', 'paint-history-list')
  if (!rows.length) {
    root.append(element('p', 'modal-subtitle', empty))
    return root
  }
  const list = element('div', 'paint-history-list')
  let offset = 0
  const more = createMenuAction('Load more', action, appendPage)
  function appendPage(): void {
    const page = rows.slice(offset, offset + HISTORY_PAGE_SIZE)
    for (const row of page) list.append(historyRow(row))
    offset += page.length
    more.hidden = offset >= rows.length
  }
  root.append(list, more)
  appendPage()
  return root
}
