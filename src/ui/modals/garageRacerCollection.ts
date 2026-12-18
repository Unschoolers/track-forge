import type { QuestSnapshot } from '@/application/progression/questService'
import { CAR_SPECS } from '@/domain/config'
import type { CarId } from '@/domain/model'
import { awardOutfit, racerCardOutfit, RACER_CARD_RARITIES, racerCardRarity, type RacerCardAward } from '@/domain/progression/racerCards'
import { availableOutfits, canonicalOwnedOutfits, defaultOutfit, equippedAvatar, equippedOutfit, legendaryOutfit } from '@/domain/progression/outfits'
import { seasonalAvatarReveal, type RewardReveal } from '@/domain/progression/rewardReveal'
import { racerArtwork } from '@/presentation/racerArtwork'
import { racerCardWeek } from '@/ui/components/racerReveal'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createUiSurface, element } from '@/ui/dom'

type OutfitAction = (car: CarId, outfitId: string) => void
interface RacerCollectionActions {
  readonly equip: OutfitAction | undefined
  readonly inspectCard: (award: RacerCardAward, trigger: HTMLButtonElement) => void
  readonly inspectAvatar: (reward: Extract<RewardReveal, { kind: 'avatar' }>, triggerAction: string) => void
}

function describeCollection(selected: CarId, snapshot: QuestSnapshot | undefined, equip: OutfitAction | undefined) {
  const awards = snapshot?.racerCards ?? []
  const selectedAwards = awards.filter(award => award.car === selected)
  const unopened = selectedAwards.filter(award => !award.revealed).sort((a, b) => a.week - b.week)
  const groups = new Map<string, RacerCardAward[]>()
  for (const award of selectedAwards) {
    const id = awardOutfit(award)
    const history = groups.get(id) ?? []
    history.push(award)
    groups.set(id, history)
  }
  const owned = canonicalOwnedOutfits(snapshot?.ownedOutfits ?? [])
  const legendary = legendaryOutfit(selected)
  const current = equippedOutfit(snapshot?.equippedOutfits, selected, owned)
  const activeAvatar = equippedAvatar(snapshot?.equippedOutfits, owned)
  const canEquip = Boolean(equip && !snapshot?.readOnly && !snapshot?.unavailable)
  const giftedCards = (snapshot?.avatarRewards ?? []).filter(reward =>
    owned.includes(reward.outfitId) && !groups.has(reward.outfitId) &&
    RACER_CARD_RARITIES.some(rarity => racerCardOutfit(selected, rarity) === reward.outfitId && rarity === reward.rarity))
  return { selected, snapshot, awards, unopened, groups, giftedCards, owned, legendary, current, activeAvatar, canEquip }
}
type Collection = ReturnType<typeof describeCollection>

function createLegendaryPreview(model: Collection, equip: OutfitAction | undefined): HTMLElement {
  const { selected, owned, legendary, current, groups, canEquip } = model
  const spec = CAR_SPECS[selected]
  const unlocked = owned.includes(legendary)
  const card = createUiSurface('section', 'garage-racer-card', 'artwork')
  card.dataset.car = selected
  card.dataset.locked = String(!unlocked)
  card.dataset.equipped = String(current === legendary)
  card.dataset.compact = String(groups.size > 0)
  const portrait = element('img', 'garage-racer-art racer-preview')
  portrait.src = racerArtwork(selected, 'Legendary')
  portrait.alt = `${spec.name}${unlocked ? ' Legendary racer' : ' locked Legendary racer preview'}`
  portrait.draggable = false
  const details = element('div', 'garage-racer-details')
  details.append(element('span', 'garage-racer-rarity', 'Legendary · Top 3'),
    element('h3', '', `${spec.name} Legendary racer`),
    element('p', 'garage-racer-status', current === legendary ? '✓ Displayed' : unlocked ? 'Owned' : 'Worldwide Weekly Cup top 3'))
  if (current === legendary) details.append(element('span', 'garage-equipped-badge', 'Displayed'))
  const action = createMenuAction(current === legendary ? 'Displayed' : unlocked ? 'Display at home' : 'Locked', `garage-outfit-${legendary}`, () => equip?.(selected, legendary))
  action.disabled = !unlocked || current === legendary || !canEquip
  action.setAttribute('aria-pressed', String(current === legendary))
  if (current !== legendary) details.append(action)
  card.append(portrait, details)
  return card
}

function createAccountAvatar(model: Collection, equip: OutfitAction | undefined): HTMLElement {
  const { activeAvatar, awards, snapshot, canEquip } = model
  const panel = createUiSurface('section', 'garage-equipped-avatar', 'dense')
  panel.setAttribute('aria-label', 'Featured home artwork')
  const heading = element('h4', 'garage-equipped-avatar-title', 'Featured home artwork')
  if (!activeAvatar) {
    panel.append(heading, element('p', 'garage-racer-status', 'No artwork displayed'))
    return panel
  }
  const activeAward = awards.find(award => awardOutfit(award) === activeAvatar.outfitId)
  const activeSeasonal = snapshot?.avatarRewards?.find(reward => reward.outfitId === activeAvatar.outfitId)
  const activeLabel = activeAward ? `${racerCardRarity(activeAward.rank, activeAward.entrants)} card` : activeSeasonal?.label ?? (activeAvatar.outfitId === legendaryOutfit(activeAvatar.car) ? 'Legendary racer' : 'avatar')
  const portrait = element('img', 'garage-equipped-avatar-art')
  portrait.src = racerArtwork(activeAvatar.car, activeAward ? racerCardRarity(activeAward.rank, activeAward.entrants) : activeAvatar.outfitId === legendaryOutfit(activeAvatar.car) ? 'Legendary' : activeSeasonal?.rarity)
  portrait.alt = ''
  portrait.draggable = false
  const clearAvatar = createMenuAction('Remove from home', 'garage-clear-avatar', () => equip?.(activeAvatar.car, defaultOutfit(activeAvatar.car)))
  clearAvatar.disabled = !canEquip
  clearAvatar.classList.add('garage-avatar-clear')
  panel.append(heading, portrait, element('p', 'garage-racer-status', `Displayed at home · ${CAR_SPECS[activeAvatar.car].name} ${activeLabel}`), clearAvatar)
  return panel
}

function createCardTile(id: string, history: RacerCardAward[], current: string, inspectCard: RacerCollectionActions['inspectCard']): HTMLElement | undefined {
  history.sort((a, b) => a.rank - b.rank || b.week - a.week)
  const best = history[0]
  if (!best) return
  if (!best.revealed) {
    const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
    const reveal = createMenuAction('Reveal new card', `garage-inspect-${id}`, () => inspectCard(best, reveal))
    tile.append(reveal)
    return tile
  }
  const rarity = racerCardRarity(best.rank, best.entrants)
  const inspect = createMenuAction(best.revealed ? 'View card' : 'Reveal card', `garage-inspect-${id}`, () => inspectCard(best, inspect))
  inspect.setAttribute('aria-label', `${best.revealed ? 'View ' : 'Reveal '}${rarity} card, World #${best.rank}`)
  const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
  const mini = element('img', 'racer-collection-art')
  mini.alt = ''
  mini.loading = 'lazy'
  mini.src = racerArtwork(best.car, rarity)
  tile.dataset.rarity = rarity
  tile.dataset.equipped = String(current === id)
  const metadata = element('div', 'racer-collection-metadata')
  if (current === id) metadata.append(element('span', 'garage-equipped-badge', 'Displayed'))
  metadata.append(element('span', 'racer-collection-rarity', rarity),
    element('strong', 'racer-collection-rank', `World #${best.rank}`),
    element('span', 'garage-racer-status', 'Collected'))
  tile.append(mini, metadata, inspect)
  const log = element('details')
  log.append(element('summary', undefined, `Cup history · ${history.length}`))
  const list = element('ul')
  for (const award of history) list.append(element('li', undefined, `World #${award.rank} · ${racerCardWeek(award.week)}`))
  log.append(list)
  tile.append(log)
  return tile
}

function createGiftedCardTile(model: Collection, reward: Collection['giftedCards'][number], actions: RacerCollectionActions): HTMLElement {
  const { selected, current, canEquip } = model
  const tile = createUiSurface('article', 'racer-collection-card', 'artwork')
  tile.dataset.rarity = reward.rarity
  tile.dataset.equipped = String(current === reward.outfitId)
  const art = element('img', 'racer-collection-art')
  art.alt = ''
  art.loading = 'lazy'
  art.src = racerArtwork(selected, reward.rarity)
  const metadata = element('div', 'racer-collection-metadata')
  metadata.append(element('span', 'racer-collection-rarity', reward.rarity),
    element('strong', 'racer-collection-rank', 'Gifted card'),
    element('span', 'garage-racer-status', current === reward.outfitId ? 'Displayed' : 'Collected'))
  const triggerAction = `garage-reveal-seasonal-${reward.outfitId}`
  const inspect = createMenuAction('View gift card', triggerAction, () => {
    const reveal = seasonalAvatarReveal({ ...reward, label: `Gifted ${reward.rarity} racer card` }, true)
    if (reveal.kind === 'avatar') actions.inspectAvatar(reveal, triggerAction)
  })
  const equip = createMenuAction(current === reward.outfitId ? 'Displayed' : 'Display at home',
    `garage-outfit-${reward.outfitId}`, () => actions.equip?.(selected, reward.outfitId))
  equip.disabled = !canEquip || current === reward.outfitId
  equip.setAttribute('aria-pressed', String(current === reward.outfitId))
  tile.append(art, metadata, inspect, equip)
  return tile
}

function createCardCollection(model: Collection, actions: RacerCollectionActions): HTMLElement {
  const collection = createUiSurface('section', 'racer-collection', 'artwork')
  collection.append(element('h3', 'garage-racer-section-title', 'Season 1 · Racer cards'))
  if (!model.groups.size && !model.giftedCards.length) collection.append(element('p', 'garage-racer-status', 'Cards earned in Weekly Cup events appear here.'))
  for (const [id, history] of model.groups) {
    const tile = createCardTile(id, history, model.current, actions.inspectCard)
    if (tile) collection.append(tile)
  }
  for (const reward of model.giftedCards) collection.append(createGiftedCardTile(model, reward, actions))
  return collection
}

function appendOtherOutfits(panel: HTMLElement, model: Collection, actions: RacerCollectionActions): void {
  const { selected, owned, legendary, groups, current, snapshot, canEquip } = model
  for (const outfitId of availableOutfits(selected, owned).filter(id => id !== legendary && id !== defaultOutfit(selected) && !groups.has(id) && !model.giftedCards.some(reward => reward.outfitId === id))) {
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
  if ((!dedicated || model.owned.includes(model.legendary)) && !model.groups.has(model.legendary) && !model.giftedCards.some(reward => reward.outfitId === model.legendary)) panel.append(createLegendaryPreview(model, actions.equip))
  appendOtherOutfits(panel, model, actions)
  if (showFeatured) panel.append(createAccountAvatar(model, actions.equip))
  if (!dedicated) {
    const walker = document.createTreeWalker(panel, NodeFilter.SHOW_TEXT)
    while (walker.nextNode()) {
      const node = walker.currentNode
      node.textContent = node.textContent?.replaceAll('Featured home artwork', 'Account avatar')
        .replaceAll('Displayed at home', 'Equipped account avatar').replaceAll('Remove from home', 'Clear avatar')
        .replaceAll('Display at home', 'Equip racer').replaceAll('Displayed', 'Equipped') ?? ''
    }
  }
}
