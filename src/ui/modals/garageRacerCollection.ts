import { winterCard } from '@/domain/progression/winterCards'
import { FORGE_PASS, forgeCardSlot } from '@/domain/progression/forgePass'
import { winterOutfitArtwork } from '@/presentation/winterArtwork'
import { applyRacerTint } from '@/ui/components/racerTint'
import { showReleasedCupScene } from '@/ui/components/cardScene'
import { applySeasonCardScene } from '@/ui/components/seasonCardScene'
import type { QuestSnapshot } from '@/application/progression/questService'
import { CAR_SPECS } from '@/domain/config'
import { CAR_IDS, type CarId } from '@/domain/model'
import { awardOutfit, racerCardOutfit, RACER_CARD_RARITIES, racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { availableOutfits, canonicalOwnedOutfits, defaultOutfit, equippedAvatar, legendaryOutfit } from '@/domain/progression/outfits'
import { cardRewardReveal, seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { menuRacer, racerArtwork, racerRewardArtwork, setRacerImage, racerCardKey, selectedRacerAward } from '@/presentation/racerArtwork'
import { createCardFoil } from '@/ui/components/racerCard'
import { racerCardWeek } from '@/ui/components/racerReveal'
import { createMenuAction } from '@/ui/menu/menuControls'
import { button, createUiSurface, element } from '@/ui/dom'

type GalleryCards = Map<HTMLElement, RewardReveal>
type OutfitAction = (car: CarId, outfitId: string) => void
interface RacerCollectionActions {
  readonly equip: OutfitAction | undefined
  readonly inspectCard: (award: RacerCardAward, trigger: HTMLButtonElement) => void
  readonly inspectAvatar: (reward: Extract<RewardReveal, { kind: 'avatar' }>, triggerAction: string) => void
}

function collectionAwards(awards: readonly RacerCardAward[], owned: readonly string[], selected: CarId): RacerCardAward[] {
  const owners = new Map<string, CarId>()
  const result: RacerCardAward[] = []
  for (const award of awards) {
    if (!owned.includes(awardOutfit(award))) continue
    const key = racerCardKey(award)
    if (!owners.has(key)) owners.set(key, award.car)
    if (owners.get(key) === selected) result.push(award)
  }
  return result
}

function describeCollection(selected: CarId, snapshot: QuestSnapshot | undefined, equip: OutfitAction | undefined) {
  const awards = snapshot?.racerCards ?? []
  const owned = canonicalOwnedOutfits(snapshot?.ownedOutfits ?? [])
  const selectedAwards = collectionAwards(awards, owned, selected)
  const unopened = selectedAwards.filter(award => !award.revealed).sort((a, b) => a.week - b.week)
  const groups = new Map<string, RacerCardAward[]>()
  for (const award of selectedAwards) {
    const id = racerCardKey(award)
    const history = groups.get(id) ?? []
    history.push(award)
    groups.set(id, history)
  }
  const legendary = legendaryOutfit(selected)
  const active = equippedAvatar(snapshot?.equippedOutfits, owned)?.outfitId
  const activeCard = selectedRacerAward(awards, active)
  const current = activeCard ? racerCardKey(activeCard) : active ?? ''
  const activeAvatar = equippedAvatar(snapshot?.equippedOutfits, owned)
  const canEquip = Boolean(equip && !snapshot?.readOnly && !snapshot?.unavailable)
  const gifts = (snapshot?.avatarRewards ?? []).filter(reward =>
    !winterCard(reward.outfitId) && owned.includes(reward.outfitId) && !selectedAwards.some(award => awardOutfit(award) === reward.outfitId) &&
    RACER_CARD_RARITIES.some(rarity => racerCardOutfit(selected, rarity) === reward.outfitId && rarity === reward.rarity))
  const editions = owned.map(winterCard).filter(card => card !== undefined).filter(card => card.car === selected)
  const collectibles = [...gifts, ...editions]
  return { selected, snapshot, awards, unopened, groups, collectibles, owned, legendary, current, activeAvatar, canEquip }
}
type Collection = ReturnType<typeof describeCollection>

function standaloneLegendary(model: Collection): boolean {
  return !model.awards.some(award => awardOutfit(award) === model.legendary) &&
    !model.collectibles.some(reward => reward.outfitId === model.legendary)
}

function createLegendaryPreview(model: Collection, equip: OutfitAction | undefined, neutral = false): HTMLElement {
  const { selected, owned, legendary, current, groups, canEquip } = model
  const spec = CAR_SPECS[selected]
  const unlocked = owned.includes(legendary)
  const card = createUiSurface('section', 'garage-racer-card', 'artwork')
  card.dataset.rarity = 'Legendary'
  card.dataset.car = selected
  card.dataset.locked = String(!unlocked)
  card.dataset.equipped = String(current === legendary)
  card.dataset.compact = String(groups.size > 0)
  const portrait = element('img', 'garage-racer-art racer-preview')
  portrait.src = racerArtwork(selected, 'Legendary')
  portrait.alt = neutral ? 'Legendary racer' : `${spec.name}${unlocked ? ' Legendary racer' : ' locked Legendary racer preview'}`
  portrait.draggable = false
  const details = element('div', 'garage-racer-details')
  details.append(element('span', 'garage-racer-rarity', neutral ? 'Legendary' : 'Legendary · Top 3'),
    element('h3', '', neutral ? 'Legendary racer' : `${spec.name} Legendary racer`),
    element('p', 'garage-racer-status', current === legendary ? '✓ Displayed' : unlocked ? 'Owned' : 'Worldwide Weekly Cup top 3'))
  if (current === legendary) details.append(element('span', 'garage-equipped-badge', 'Displayed'))
  const action = createMenuAction(current === legendary ? 'Displayed' : unlocked ? 'Display at home' : 'Locked', `garage-outfit-${legendary}`, () => equip?.(selected, legendary))
  action.disabled = !unlocked || current === legendary || !canEquip
  action.setAttribute('aria-pressed', String(current === legendary))
  if (current !== legendary) details.append(action)
  card.append(portrait, details)
  return card
}

function createAccountAvatar(model: Collection, equip: OutfitAction | undefined, compact = false): HTMLElement {
  const { activeAvatar, awards, snapshot, canEquip } = model
  const panel = createUiSurface('section', 'garage-equipped-avatar', 'dense')
  panel.setAttribute('aria-label', 'Featured home artwork')
  const heading = element('h4', 'garage-equipped-avatar-title', compact ? 'Home artwork' : 'Featured home artwork')
  if (!activeAvatar) {
    const clear = createMenuAction('Remove from home', 'garage-clear-avatar', () => {})
    clear.classList.add('garage-avatar-clear')
    clear.disabled = true
    panel.append(heading, element('p', 'garage-racer-status', 'No artwork displayed'), clear)
    return panel
  }
  const activeAward = selectedRacerAward(awards, activeAvatar.outfitId)
  const activeSeasonal = snapshot?.avatarRewards?.find(reward => reward.outfitId === activeAvatar.outfitId)
  const activeLabel = activeAward ? `${activeAward.racerReward?.label ?? racerCardRarity(activeAward.rank, activeAward.entrants)} card` : activeSeasonal?.label ?? (activeAvatar.outfitId === legendaryOutfit(activeAvatar.car) ? 'Legendary racer' : 'artwork')
  const portrait = element('img', 'garage-equipped-avatar-art')
  const fallback = racerArtwork(activeAvatar.car, activeAward ? racerCardRarity(activeAward.rank, activeAward.entrants) : activeSeasonal?.rarity)
  setRacerImage(portrait, menuRacer(snapshot)?.artwork ?? fallback, fallback)
  portrait.alt = ''
  portrait.draggable = false
  const clearAvatar = createMenuAction(compact ? 'Remove' : 'Remove from home', 'garage-clear-avatar', () => equip?.(activeAvatar.car, defaultOutfit(activeAvatar.car)))
  if (compact) clearAvatar.setAttribute('aria-label', 'Remove from home')
  clearAvatar.disabled = !canEquip
  clearAvatar.classList.add('garage-avatar-clear')
  panel.append(heading, portrait, element('p', 'garage-racer-status', `Displayed at home · ${activeLabel}`), clearAvatar)
  return panel
}

function artworkTrigger(label: string, action: string, onClick: () => void): HTMLButtonElement {
  const trigger = button('', action, onClick, 'racer-gallery-card-trigger')
  trigger.dataset.uiSurface = 'artwork'
  trigger.setAttribute('aria-label', label)
  return trigger
}

function createCardTile(id: string, history: RacerCardAward[], current: string, inspectCard: RacerCollectionActions['inspectCard'], gallery?: GalleryCards): HTMLElement | undefined {
  const revealed = history.filter(award => award.revealed).sort((a, b) => a.rank - b.rank || b.week - a.week)
  const best = revealed[0] ?? history[0]
  if (!best) return
  if (!best.revealed) {
    const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
    const reveal = createMenuAction('Reveal new card', `garage-inspect-${id}`, () => inspectCard(best, reveal))
    tile.append(reveal)
    return tile
  }
  const rarity = racerCardRarity(best.rank, best.entrants)
  const label = `View ${rarity} card, World #${best.rank}${current === racerCardKey(best) ? ', displayed at home' : ''}`
  const inspect: HTMLButtonElement = gallery
    ? artworkTrigger(label, `garage-inspect-${id}`, () => inspectCard(best, inspect))
    : createMenuAction('View card', `garage-inspect-${id}`, () => inspectCard(best, inspect))
  inspect.setAttribute('aria-label', label)
  const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
  const mini = element('img', 'racer-collection-art')
  mini.alt = ''
  mini.loading = 'lazy'
  setRacerImage(mini, best.racerReward ? racerRewardArtwork(best.racerReward, rarity) : racerArtwork(best.car, rarity), racerArtwork(best.car, rarity))
  tile.dataset.rarity = rarity
  tile.dataset.equipped = String(current === racerCardKey(best))
  const metadata = element('span', 'racer-collection-metadata')
  if (current === racerCardKey(best)) metadata.append(element('span', 'garage-equipped-badge', 'Displayed'))
  metadata.append(element('span', 'racer-collection-rarity', rarity),
    element('strong', 'racer-collection-rank', `World #${best.rank}`),
    element('span', 'garage-racer-status', 'Collected'))
  if (gallery) {
    gallery.set(tile, cardRewardReveal(best))
    applyRacerTint(mini, tile)
    inspect.append(mini, createCardFoil(), metadata)
    tile.append(inspect)
  } else {
    const portrait = element('span', 'garage-card-portrait')
    portrait.append(mini)
    tile.append(portrait, metadata, inspect, createCupHistory(revealed))
  }
  showReleasedCupScene(tile, best.racerReward, rarity)
  return tile
}

function createCupHistory(revealed: RacerCardAward[]): HTMLElement {
  const log = element('details', 'collection-cup-history')
  log.append(element('summary', undefined, `Cup history · ${revealed.length}`))
  const list = element('ul')
  for (const award of revealed) list.append(element('li', undefined, `World #${award.rank} · ${racerCardWeek(award.week)}`))
  log.append(list)
  return log
}

function createCollectibleTile(model: Collection, reward: Collection['collectibles'][number], actions: RacerCollectionActions, gallery?: GalleryCards): HTMLElement {
  const { selected, current, canEquip } = model
  const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
  tile.dataset.rarity = reward.rarity
  tile.dataset.equipped = String(current === reward.outfitId)
  const art = element('img', 'racer-collection-art')
  art.alt = ''
  art.loading = 'lazy'
  const edition = winterCard(reward.outfitId)
  art.src = winterOutfitArtwork(reward.outfitId) ?? racerArtwork(selected, reward.rarity)
  const metadata = element('span', 'racer-collection-metadata')
  metadata.append(element('span', 'racer-collection-rarity', reward.rarity),
    element('strong', 'racer-collection-rank', edition ? FORGE_PASS.title : 'Gifted card'),
    element('span', 'garage-racer-status', current === reward.outfitId ? 'Displayed' : 'Collected'))
  const triggerAction = `garage-reveal-seasonal-${reward.outfitId}`
  const reveal = seasonalAvatarReveal(edition ?? { ...reward, label: `Gifted ${reward.rarity} racer card` }, true)
  const inspectReward = () => {
    if (reveal.kind === 'avatar') actions.inspectAvatar(reveal, triggerAction)
  }
  if (gallery) {
    if (current === reward.outfitId) metadata.append(element('span', 'garage-equipped-badge', 'Displayed'))
    const inspect = artworkTrigger(`View ${edition?.label ?? 'gifted'} ${reward.rarity} card${current === reward.outfitId ? ', displayed at home' : ''}`, triggerAction, inspectReward)
    if (edition) {
      gallery.set(tile, reveal)
      applySeasonCardScene(tile, art, reward.outfitId)
    } else applyRacerTint(art, tile)
    inspect.append(art, createCardFoil(), metadata)
    tile.append(inspect)
    return tile
  }
  const inspect = createMenuAction(edition ? 'View card' : 'View gift card', triggerAction, inspectReward)
  const equip = createMenuAction(current === reward.outfitId ? 'Displayed' : 'Display at home',
    `garage-outfit-${reward.outfitId}`, () => actions.equip?.(selected, reward.outfitId))
  equip.disabled = !canEquip || current === reward.outfitId
  equip.setAttribute('aria-pressed', String(current === reward.outfitId))
  tile.append(art, metadata, inspect, equip)
  return tile
}

function createCardCollection(model: Collection, actions: RacerCollectionActions): HTMLElement {
  const collection = createUiSurface('section', 'racer-collection', 'artwork')
  collection.append(element('h3', 'garage-racer-section-title', 'Racer cards'))
  if (!model.groups.size && !model.collectibles.length) collection.append(element('p', 'garage-racer-status', 'Cards earned in Weekly Cup events appear here.'))
  for (const [id, history] of model.groups) {
    const tile = createCardTile(id, history, model.current, actions.inspectCard)
    if (tile) collection.append(tile)
  }
  for (const reward of model.collectibles) collection.append(createCollectibleTile(model, reward, actions))
  return collection
}

function appendOtherOutfits(panel: HTMLElement, model: Collection, actions: RacerCollectionActions): void {
  const { selected, owned, legendary, current, snapshot, canEquip } = model
  for (const outfitId of availableOutfits(selected, owned).filter(id => id !== legendary && id !== defaultOutfit(selected) && !model.awards.some(award => awardOutfit(award) === id) && !model.collectibles.some(reward => reward.outfitId === id))) {
    const equipped = current === outfitId
    const avatar = snapshot?.avatarRewards?.find(reward => reward.outfitId === outfitId)
    const label = avatar?.label ?? outfitId.split(':')[1]
    if (label === undefined) throw new Error(`Invalid outfit ID: ${outfitId}`)
    const action = createMenuAction(`${label}${equipped ? ' · Displayed' : ' · Display at home'}`, `garage-outfit-${outfitId}`, () => actions.equip?.(selected, outfitId))
    action.disabled = equipped || !canEquip
    action.setAttribute('aria-pressed', String(equipped))
    panel.append(action)
    if (!avatar) continue
    const triggerAction = `garage-reveal-seasonal-${outfitId}`
    const inspect = createMenuAction(`View ${avatar.label} · ${avatar.rarity}`, triggerAction, () => {
      const reward = seasonalAvatarReveal(avatar, true)
      if (reward.kind === 'avatar') actions.inspectAvatar(reward, triggerAction)
    })
    panel.append(inspect)
  }
}

export function renderGarageRacerCollection(panel: HTMLElement, selected: CarId, snapshot: QuestSnapshot | undefined, actions: RacerCollectionActions, options: { showFeatured?: boolean; dedicated?: boolean } = {}): void {
  const { showFeatured = true, dedicated = false } = options
  const model = describeCollection(selected, snapshot, actions.equip)
  const collectionHeader = element('header', 'garage-racer-heading')
  collectionHeader.append(element('h3', '', `${CAR_SPECS[selected].name} racer collection`))
  panel.replaceChildren(collectionHeader)
  const next = model.unopened[0]
  if (next) {
    const reveal = createMenuAction(`Reveal new card · ${model.unopened.length}`, 'garage-reveal-racer', () => actions.inspectCard(next, reveal), 'primary')
    panel.append(reveal)
  }
  panel.append(createCardCollection(model, actions))
  // A historical entitlement may not have a dated card receipt. Never fabricate one.
  if ((!dedicated || model.owned.includes(model.legendary)) && standaloneLegendary(model)) panel.append(createLegendaryPreview(model, actions.equip))
  appendOtherOutfits(panel, model, actions)
  if (showFeatured) panel.append(createAccountAvatar(model, actions.equip))
}

interface Entry { node: HTMLElement; order: number; category: 'cups' | 'season' | 'other' }

function appendCupEntries(model: Collection, actions: RacerCollectionActions, entries: Entry[], cards: GalleryCards): void {
  const next = model.unopened[0]
  if (next && model.groups.get(racerCardKey(next))?.some(card => card.revealed)) {
    const reveal = createMenuAction('Reveal new card', `garage-reveal-racer-${model.selected}`, () => actions.inspectCard(next, reveal))
    entries.push({ node: reveal, order: next.week, category: 'cups' })
  }
  for (const [id, history] of model.groups) {
    const tile = createCardTile(id, history, model.current, actions.inspectCard, cards)
    if (tile) entries.push({ node: tile, order: Math.max(...history.filter(card => card.revealed).map(card => card.week), 0), category: 'cups' })
  }
}

function appendOtherEntries(model: Collection, actions: RacerCollectionActions, entries: Entry[]) {
  if (model.owned.includes(model.legendary) && standaloneLegendary(model)) {
    entries.push({ node: createLegendaryPreview(model, actions.equip, true), order: 0, category: 'other' })
  }
  const other = element('div')
  appendOtherOutfits(other, model, actions)
  for (const node of [...other.children]) if (node instanceof HTMLElement) entries.push({ node, order: 0, category: 'other' })
}

/** Keep receipts, seasonal cards and other entitlements in separate categories. */
export function renderRacerGallery(panel: HTMLElement, snapshot: QuestSnapshot | undefined, actions: RacerCollectionActions): () => RewardReveal[] {
  const cards: GalleryCards = new Map()
  const gallery = createUiSurface('section', 'racer-collection', 'artwork')
  gallery.setAttribute('aria-label', 'Racer cards')
  panel.replaceChildren(gallery)
  const entries: Entry[] = []
  for (const car of CAR_IDS) {
    const model = describeCollection(car, snapshot, actions.equip)
    appendCupEntries(model, actions, entries, cards)
    for (const reward of model.collectibles) {
      const winter = winterCard(reward.outfitId)
      entries.push({
        node: createCollectibleTile(model, reward, actions, cards),
        order: winter ? forgeCardSlot(winter.car, winter.rarity).day : 0,
        category: winter ? 'season' : 'other',
      })
    }
    appendOtherEntries(model, actions, entries)
  }
  entries.sort((a, b) => b.order - a.order)
  for (const { node, category } of entries) {
    node.dataset.collectionCategory = category
    gallery.append(node)
  }
  // The filter bar reorders and hides tiles. Follow its order, skipping unopened rewards.
  return () => {
    const visible: RewardReveal[] = []
    for (const node of gallery.children) {
      if (!(node instanceof HTMLElement) || node.hidden) continue
      const card = cards.get(node)
      if (card) visible.push(card)
    }
    return visible
  }
}
