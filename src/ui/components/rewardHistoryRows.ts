import { PASS_NAME } from '@/domain/gameBrand'
import { FORGE_PASS, forgeLevel } from '@/domain/progression/forgePass'
import { seasonSlots } from '@/domain/progression/seasonDefinition'
import { CAR_SPECS } from '@/domain/config'
import type { QuestSnapshot } from '@/application/progression/questService'
import { canonicalOwnedOutfits, isCollectibleOutfit, outfitCar } from '@/domain/progression/outfits'
import { awardOutfit, racerCardRarity } from '@/domain/progression/racerCards'
import { isStudioSkinId } from '@/domain/progression/vehicleSkinId'
import { VEHICLE_SKINS, vehicleSkinDefinition, VINTAGE_SKIN_ID, MONSTER_TRUCK_SKIN_ID, SLEIGH_SKIN_ID } from '@/domain/progression/vehicleSkins'
import type { CollectibleHistoryMetadata, OutfitHistorySource, ProgressionHistory } from '@/domain/progression/progressionHistory'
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

function sourceDescription(source: OutfitHistorySource | undefined): string {
  if (source) return `Seasonal quest · ${source.eventId} · Acquisition date unavailable`
  return 'Owned · Acquisition date unavailable'
}

export function collectibleHistoryRows(snapshot: QuestSnapshot, metadata: CollectibleHistoryMetadata = {}): RewardHistoryRow[] {
  const sources = new Map(metadata.outfits?.map(source => [source.outfitId, source]))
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
    rows.push({ id: `outfit:${avatar.outfitId}`, title: `${avatar.label} · ${avatar.rarity} avatar`, detail: sourceDescription(sources.get(avatar.outfitId)) })
  }
  for (const outfitId of owned) {
    if (represented.has(outfitId)) continue
    const car = outfitCar(outfitId)
    if (!car) continue
    rows.push({ id: `outfit:${outfitId}`, title: `${CAR_SPECS[car].name} · Racer outfit`, detail: sourceDescription(sources.get(outfitId)) })
  }
  appendSkinHistory(rows, snapshot, metadata)
  for (const grant of metadata.legacyCupGrants ?? []) {
    const car = outfitCar(grant.outfitId)
    if (!car) continue
    rows.push({ id: `legacy-cup:${grant.week}`, title: `${CAR_SPECS[car].name} · Retired participation reward`,
      detail: `Weekly Cup · ${racerCardWeek(grant.week)} · Acquired ${new Date(grant.at).toLocaleString()} · No longer equippable` })
  }
  return rows
}

function sleighHistoryDetail(snapshot: QuestSnapshot): string {
  const winter = `Vehicle skin · ${FORGE_PASS.title} ${PASS_NAME} · Level ${FORGE_PASS.levels}`
  if (forgeLevel(snapshot.forgePass) >= FORGE_PASS.levels) return winter
  const passes = [...(snapshot.seasonPasses ?? [])].sort((left, right) => left.season.startsAt - right.season.startsAt)
  for (const { season, progress } of passes) {
    const level = forgeLevel(progress)
    const slot = seasonSlots(season).find(({ day, reward }) => day <= level && reward?.kind === 'sleigh')
    if (!slot) continue
    const milestone = slot.day === 0 ? 'Welcome reward' : `Level ${slot.day}`
    return `Vehicle skin · ${season.title} ${PASS_NAME} · ${milestone}`
  }
  return winter
}

function appendSkinHistory(rows: RewardHistoryRow[], snapshot: QuestSnapshot, metadata: CollectibleHistoryMetadata): void {
  if (snapshot.vintageSkin) rows.push({ id: `skin:${VINTAGE_SKIN_ID}`, title: VEHICLE_SKINS[VINTAGE_SKIN_ID].label,
    detail: metadata.vintageCup
      ? `Vehicle skin · Qualifying ${metadata.vintageCup.title} · ${racerCardWeek(metadata.vintageCup.week)} · Acquisition date unavailable`
      : 'Vehicle skin · Weekly Cup podium reward · Acquisition date unavailable' })
  if (snapshot.sleighSkin) rows.push({ id: `skin:${SLEIGH_SKIN_ID}`, title: VEHICLE_SKINS[SLEIGH_SKIN_ID].label,
    detail: sleighHistoryDetail(snapshot) })
  if (snapshot.monsterTruckSkin) rows.push({ id: `skin:${MONSTER_TRUCK_SKIN_ID}`, title: VEHICLE_SKINS[MONSTER_TRUCK_SKIN_ID].label,
    detail: 'Vehicle skin · Weekly Cup podium reward · Acquisition date unavailable' })
  for (const id of Object.keys(snapshot.studioSkins ?? {}).filter(isStudioSkinId)) {
    rows.push({ id: `skin:${id}`, title: vehicleSkinDefinition(id).label,
      detail: 'Vehicle skin · Weekly Cup podium reward · Acquisition date unavailable' })
  }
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

/** Keep the previously opened page count when refreshing committed receipts. */
export function createHistoryGroup(initial: readonly RewardHistoryRow[], empty: string, action: string) {
  const root = element('div', 'paint-history-list')
  const list = element('div', 'paint-history-list')
  const status = element('p', 'modal-subtitle', empty)
  let rows = initial
  let visible = HISTORY_PAGE_SIZE
  const more = createMenuAction('Load more', action, appendPage)
  function update(next: readonly RewardHistoryRow[]): void {
    rows = next
    list.replaceChildren(...rows.slice(0, visible).map(historyRow))
    status.hidden = rows.length > 0
    more.hidden = visible >= rows.length
  }
  function appendPage(): void {
    const page = rows.slice(visible, visible + HISTORY_PAGE_SIZE)
    for (const row of page) list.append(historyRow(row))
    visible += HISTORY_PAGE_SIZE
    more.hidden = visible >= rows.length
  }
  root.append(list, status, more)
  update(initial)
  return { root, update }
}
