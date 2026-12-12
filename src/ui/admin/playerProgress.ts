import { isCarId, type CarId } from '@/domain/carId'
import { CAR_SPECS } from '@/domain/config'
import { decodeDriverProgress, driverLevel, masteryStars } from '@/domain/progression/driverXp'
import { QUEST_RULES, type QuestKind, type QuestPeriod } from '@/domain/progression/quests'
import { RACER_CARD_RARITIES, racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { outfitCar } from '@/domain/progression/outfits'
import { weeklyCup } from '@/domain/race/cupLeaderboard'
import { racerArtwork } from '@/presentation/racerArtwork'
import { createUiSurface, element } from '@/ui/dom'
import './playerProgress.css'

const QUESTS: readonly QuestKind[] = ['build', 'finish', 'win', 'multiplayer', 'ghost']
const QUEST_LABELS: Record<QuestKind, string> = {
  build: 'Build a track', finish: 'Finish races', win: 'Win races',
  multiplayer: 'Finish multiplayer races', ghost: 'Beat a ghost',
}
const CAR_LABEL: Record<CarId, string> = { blue: 'Blue', red: 'Red', green: 'Green', yellow: 'Yellow' }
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
  metric.append(element('strong', '', 'Level ' + level.level), element('span', '', xp.toLocaleString() + ' XP'))
  const bar = element('progress', 'admin-player-xp')
  bar.max = level.required
  bar.value = level.xp
  bar.setAttribute('aria-label', 'Progress toward driver level ' + (level.level + 1))
  metric.append(bar, element('span', 'admin-muted', level.xp.toLocaleString() + ' / ' + level.required.toLocaleString() + ' XP to next level'))
  const footer = element('p', 'admin-muted', Object.keys(mastery).length + ' tracks with mastery · ' + stars + ' stars')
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
    for (const kind of QUESTS) {
      const count = counts[kind]
      if (!validCount(count)) continue
      const target = QUEST_RULES[kind][period].target
      const row = element('div', 'admin-player-quest-row')
      const labels = element('div')
      labels.append(element('span', '', QUEST_LABELS[kind]), element('span', 'admin-muted', Math.min(count, target) + ' / ' + target))
      const meter = element('progress', '')
      meter.max = target
      meter.value = Math.min(count, target)
      meter.setAttribute('aria-label', QUEST_LABELS[kind] + ' ' + period + ' progress')
      row.append(labels, meter)
      column.append(row)
    }
    const claimed = Array.isArray(data?.claimed) ? data.claimed.filter(item => typeof item === 'string') : []
    const complete = QUESTS.filter(kind => validCount(counts[kind]) && counts[kind] >= QUEST_RULES[kind][period].target).length
    column.append(element('p', 'admin-muted', complete + ' / 5 complete · ' + claimed.length + ' rewards claimed'))
    grid.append(column)
  }
  section.append(grid)
  return section
}

function collectionSummary(rawCards: readonly unknown[], rawOutfits: readonly unknown[], rawSeasonal: readonly unknown[]): HTMLElement {
  const section = createUiSurface('section', 'admin-player-progression-block', 'dense')
  section.append(element('h3', '', 'Racer collection'))
  const cards: RacerCardAward[] = rawCards.flatMap(item => {
    const entry = record(item)
    if (!entry || !validCount(entry.week) || !isCarId(entry.car) || !validCount(entry.rank) || !validCount(entry.entrants) ||
        entry.rank < 1 || entry.entrants < entry.rank || typeof entry.revealed !== 'boolean') return []
    try { weeklyCup(entry.week); return [entry as unknown as RacerCardAward] } catch { return [] }
  })
  const cardGrid = createUiSurface('div', 'admin-player-card-grid', 'dense')
  for (const card of cards.slice(-RECENT_CARDS).reverse()) cardGrid.append(cardTile(card))
  if (cards.length) {
    const label = cards.length + ' racer card' + (cards.length === 1 ? '' : 's')
    section.append(element('p', 'admin-muted admin-player-collection-count', label + (cards.length > RECENT_CARDS ? ' · latest ' + RECENT_CARDS : '')))
    section.append(cardGrid)
  }
  const seasonal = rawSeasonal.flatMap(item => {
    const entry = record(item)
    if (!entry || typeof entry.id !== 'string' || !validCount(entry.count) || typeof entry.completed !== 'boolean') return []
    return [entry]
  })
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
  const outfits = [...new Set(rawOutfits.filter((id): id is string => typeof id === 'string' && isCarId(id.split(':')[0]) && id !== id.split(':')[0] + ':default'))]
  if (outfits.length) {
    section.append(element('p', 'admin-muted admin-player-collection-count', outfits.length + ' owned outfits'))
    const outfitGrid = createUiSurface('div', 'admin-player-outfit-grid', 'dense')
    for (const id of outfits.slice(0, 8)) {
      const car = outfitCar(id)
      if (!car) continue
      const rarity = RACER_CARD_RARITIES.find(value => id === car + ':s1-' + value.toLowerCase().replace(' ', '-'))
      const art = element('img', 'admin-player-outfit-art')
      art.src = racerArtwork(car, rarity)
      art.alt = CAR_SPECS[car].name + ' racer outfit'
      art.loading = 'lazy'
      const tile = createUiSurface('article', 'admin-player-outfit', 'artwork')
      tile.append(art, element('strong', '', rewardLabels.get(id) ?? outfitLabel(id, car)))
      outfitGrid.append(tile)
    }
    section.append(outfitGrid)
    if (outfits.length > 8) section.append(element('p', 'admin-muted', (outfits.length - 8) + ' more outfits'))
  }
  return section
}

function cardTile(card: RacerCardAward): HTMLElement {
  const car = card.car
  const rarity = racerCardRarity(card.rank, card.entrants)
  const cup = weeklyCup(card.week)
  const tile = createUiSurface('article', 'admin-player-card', 'artwork')
  const art = element('img', 'admin-player-card-art')
  art.src = racerArtwork(car, rarity)
  art.alt = CAR_SPECS[car].name + ' ' + rarity + ' racer card'
  art.loading = 'lazy'
  tile.append(art, element('span', 'admin-player-card-rarity', rarity), element('strong', '', cup.title),
    element('span', 'admin-muted', CAR_LABEL[car] + ' · #' + card.rank + ' of ' + card.entrants))
  return tile
}

function outfitLabel(id: string, car: CarId): string {
  if (id === car + ':s1-common') return CAR_LABEL[car] + ' Common card'
  if (id === car + ':s1-rare') return CAR_LABEL[car] + ' Rare card'
  if (id === car + ':s1-super-rare') return CAR_LABEL[car] + ' Super Rare card'
  if (id === car + ':s1-legendary') return CAR_LABEL[car] + ' Legendary card'
  if (id === car + ':podium-racer') return CAR_LABEL[car] + ' Podium racer'
  const suffix = id.slice(car.length + 1)
  return suffix.split('-').map(word => word ? word.charAt(0).toUpperCase() + word.slice(1) : '').join(' ')
}
