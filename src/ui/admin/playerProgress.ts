import { isCarId, type CarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { decodeDriverProgress, driverLevel, masteryStars } from '@/domain/progression/driverXp'
import { QUEST_KINDS, QUEST_RULES, type QuestPeriod } from '@/domain/progression/quests'
import { RACER_CARD_RARITIES, racerCardOutfit, racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { canonicalOwnedOutfits, isCollectibleOutfit, outfitCar } from '@/domain/progression/outfits'
import { isWeeklyCupId, weeklyCup } from '@/domain/race/cupLeaderboard'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createUiSurface, element } from '@/ui/dom'
import './playerProgress.css'

const RECENT_CARDS = 4

function record(value: unknown): Record<string, unknown> | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : undefined
}

function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}

/** Compact, read-only progression summary for the admin player record. */
export function playerProgress(progress: Record<string, unknown>): HTMLElement {
  const root = element('div', 'admin-player-progression')
  const heading = element('div', 'admin-player-progression-heading')
  heading.append(element('h2', '', 'Progression & collection'), element('span', 'admin-muted', 'Read only'))
  root.append(heading)

  const driver = decodeDriverProgress(progress.driverProgress)
  if (driver) root.append(driverSummary(driver))
  const quests = record(progress.quests)
  if (quests) root.append(questSummary(quests))
  const cards = Array.isArray(progress.racerCards) ? progress.racerCards : []
  const outfits = Array.isArray(progress.ownedOutfits) ? progress.ownedOutfits : []
  const seasons = Array.isArray(progress.seasonalProgress) ? progress.seasonalProgress : []
  if (cards.length || outfits.length || seasons.length) root.append(collectionSummary(cards, outfits, seasons))
  return root
}

function driverSummary(driver: ReturnType<typeof decodeDriverProgress> & {}): HTMLElement {
  const xp = driver.totalXp
  const level = driverLevel(xp)
  const mastery = driver.mastery
  const stars = Object.values(mastery).reduce((sum, item) => sum + masteryStars(item), 0)
  const section = createUiSurface('section', 'admin-player-progression-block', 'dense')
  section.append(element('h3', '', 'Driver progression'))
  const metric = element('div', 'admin-player-driver-metric')
  metric.append(element('strong', '', `Level ${level.level}`), element('span', '', `${xp.toLocaleString()} XP`))
  const bar = element('progress', 'admin-player-xp')
  bar.max = level.required
  bar.value = level.xp
  bar.setAttribute('aria-label', `Progress toward driver level ${level.level + 1}`)
  metric.append(bar, element('span', 'admin-muted', `${level.xp.toLocaleString()} / ${level.required.toLocaleString()} XP to next level`))
  const footer = element('p', 'admin-muted', `${Object.keys(mastery).length} tracks with mastery · ${stars} stars`)
  section.append(metric, footer)
  return section
}

function questSummary(quests: Record<string, unknown>): HTMLElement {
  const section = createUiSurface('section', 'admin-player-progression-block', 'dense')
  section.append(element('h3', '', 'Quests'))
  const grid = element('div', 'admin-player-quest-grid')
  for (const period of ['daily', 'weekly'] as const satisfies readonly QuestPeriod[]) {
    const data = record(quests[period])
    const counts = record(data?.counts)
    if (!counts) continue
    const column = element('div', 'admin-player-quest-period')
    column.append(element('h4', '', period === 'daily' ? 'Daily' : 'Weekly'))
    for (const kind of QUEST_KINDS) {
      const count = counts[kind]
      if (!validCount(count)) continue
      const target = QUEST_RULES[kind][period].target
      const row = element('div', 'admin-player-quest-row')
      const labels = element('div')
      labels.append(element('span', '', QUEST_RULES[kind].label), element('span', 'admin-muted', `${Math.min(count, target)} / ${target}`))
      const meter = element('progress', '')
      meter.max = target
      meter.value = Math.min(count, target)
      meter.setAttribute('aria-label', `${QUEST_RULES[kind].label} ${period} progress`)
      row.append(labels, meter)
      column.append(row)
    }
    const claimed = Array.isArray(data?.claimed) ? data.claimed.filter(item => typeof item === 'string') : []
    const complete = QUEST_KINDS.filter(kind => validCount(counts[kind]) && counts[kind] >= QUEST_RULES[kind][period].target).length
    column.append(element('p', 'admin-muted', `${complete} / ${QUEST_KINDS.length} complete · ${claimed.length} rewards claimed`))
    grid.append(column)
  }
  section.append(grid)
  return section
}

function appendSeasonProgress(section: HTMLElement, seasonal: Record<string, unknown>[]) {
  const rewardLabels = new Map<string, string>()
  for (const item of seasonal) {
    const entry = record(item)
    const reward = record(entry?.avatarReward)
    if (typeof reward?.outfitId === 'string' && typeof reward.label === 'string') rewardLabels.set(reward.outfitId, reward.label)
  }
  if (seasonal.length) {
    const seasonSection = createUiSurface('section', 'admin-player-season-summary', 'artwork')
    seasonSection.append(element('h4', '', 'Season progress'))
    for (const entry of seasonal) {
      const reward = record(entry.avatarReward)
      const row = element('div', 'admin-player-season-row')
      row.append(element('strong', '', entry.id as string), element('span', '', entry.count + (entry.completed ? ' · Complete' : ' · In progress')))
      if (typeof reward?.label === 'string') row.append(element('span', 'admin-muted', reward.label))
      seasonSection.append(row)
    }
    section.append(seasonSection)
  }
  return rewardLabels
}

function appendRecentCards(section: HTMLElement, cards: RacerCardAward[]): void {
  const cardGrid = createUiSurface('div', 'admin-player-card-grid', 'dense')
  for (const card of cards.sort((a, b) => b.week - a.week).slice(0, RECENT_CARDS)) cardGrid.append(cardTile(card))
  if (cards.length) {
    const label = `${cards.length} racer card${cards.length === 1 ? '' : 's'}`
    section.append(element('p', 'admin-muted admin-player-collection-count', label + (cards.length > RECENT_CARDS ? ` · latest ${RECENT_CARDS}` : '')))
    section.append(cardGrid)
  }
}

function collectionSummary(rawCards: readonly unknown[], rawOutfits: readonly unknown[], rawSeasonal: readonly unknown[]): HTMLElement {
  const section = createUiSurface('section', 'admin-player-progression-block', 'dense')
  section.append(element('h3', '', 'Racer collection'))
  const cards = rawCards.flatMap(parseCard)
  appendRecentCards(section, cards)
  const seasonal = rawSeasonal.flatMap(parseSeasonalProgress)
  const rewardLabels = appendSeasonProgress(section, seasonal)
  const outfits = canonicalOwnedOutfits(rawOutfits.filter(isCollectibleOutfit))
  if (outfits.length) {
    section.append(element('p', 'admin-muted admin-player-collection-count', `${outfits.length} owned outfits`))
    const outfitGrid = createUiSurface('div', 'admin-player-outfit-grid', 'dense')
    for (const id of outfits.slice(0, 8)) {
      const car = outfitCar(id)
      if (!car) continue
      const rarity = RACER_CARD_RARITIES.find(value => id === racerCardOutfit(car, value))
      const art = element('img', 'admin-player-outfit-art')
      art.src = racerArtwork(car, rarity)
      art.alt = `${CAR_SPECS[car].name} racer outfit`
      art.loading = 'lazy'
      const tile = createUiSurface('article', 'admin-player-outfit', 'artwork')
      tile.append(art, element('strong', '', rewardLabels.get(id) ?? outfitLabel(id, car)))
      outfitGrid.append(tile)
    }
    section.append(outfitGrid)
    if (outfits.length > 8) section.append(element('p', 'admin-muted', `${outfits.length - 8} more outfits`))
  }
  return section
}

function parseCard(item: unknown): RacerCardAward[] {
  const entry = record(item)
  if (!entry || !validCount(entry.week) || !isCarId(entry.car) || !validCount(entry.rank) || !validCount(entry.entrants)) return []
  if (entry.rank < 1 || entry.entrants < entry.rank || typeof entry.revealed !== 'boolean' || !isWeeklyCupId(entry.week)) return []
  return [{ week: entry.week, car: entry.car, rank: entry.rank, entrants: entry.entrants, revealed: entry.revealed }]
}

function parseSeasonalProgress(item: unknown): Record<string, unknown>[] {
  const entry = record(item)
  return entry && typeof entry.id === 'string' && validCount(entry.count) && typeof entry.completed === 'boolean' ? [entry] : []
}

function cardTile(card: RacerCardAward): HTMLElement {
  const car = card.car
  const rarity = racerCardRarity(card.rank, card.entrants)
  const cup = weeklyCup(card.week)
  const tile = createUiSurface('article', 'admin-player-card', 'artwork')
  const art = element('img', 'admin-player-card-art')
  art.src = racerArtwork(car, rarity)
  art.alt = `${CAR_SPECS[car].name} ${rarity} racer card`
  art.loading = 'lazy'
  tile.append(art, element('span', 'admin-player-card-rarity', rarity), element('strong', '', cup.title),
    element('span', 'admin-muted', `${CAR_SPECS[car].name} · #${card.rank} of ${card.entrants}`))
  return tile
}

function outfitLabel(id: string, car: CarId): string {
  const rarity = RACER_CARD_RARITIES.find(tier => racerCardOutfit(car, tier) === id)
  if (rarity) return `${CAR_SPECS[car].name} ${rarity} card`
  const suffix = id.slice(car.length + 1)
  return suffix.split('-').map(word => word ? word.charAt(0).toUpperCase() + word.slice(1) : '').join(' ')
}
