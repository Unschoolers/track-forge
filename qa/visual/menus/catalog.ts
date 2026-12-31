import type { QuestSnapshot } from '@/application/progression/questService'
import { createPaintInventory, paintTotal } from '@/domain/progression/carPaint'
import { DEFAULT_REACTION_LOADOUT } from '@/domain/progression/reactionLoadout'
import { paintDelta } from '@/domain/progression/paintTransaction'
import { newQuestLedger, type QuestLedger } from '@/domain/progression/quests'
import { awardOutfit, RACER_CARD_FEATURES, type RacerCardAward, type RacerCardRarity } from '@/domain/progression/racerCards'
import type { ShopItemId } from '@/domain/progression/shopCatalog'
import { DEFAULT_SHOP_CONFIG, type ShopConfig } from '@/domain/progression/shopOffers'
import type { ShopWallet } from '@/domain/progression/shopWallet'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { PODIUM_CUP_START, weeklyCup } from '@/domain/race/cupLeaderboard'
import { createAvatarSelectionModal } from '@/ui/modals/avatarSelectionModal'
import { createGarageModal } from '@/ui/modals/garageModal'
import { createRacerCollectionModal } from '@/ui/modals/racerCollectionModal'
import { createShopModal } from '@/ui/modals/shopModal'
import { createTopperSelectionModal } from '@/ui/modals/topperSelectionModal'
import { activate, previewTime as NOW, menuState, noop, onDispose } from './fixtures'

const DAYS_PER_WEEK = 7
const inventory = { ...createPaintInventory(), cyan: 28, orange: 12, gold: 14, silver: 24, yellow: 9, red: 32, violet: 13 }
const ledger: QuestLedger = {
  ...newQuestLedger(NOW), inventory, balance: paintTotal(inventory),
  paintGarage: {
    blue: { owned: ['cyan', 'turquoise', 'silver'], equipped: 'turquoise' },
    red: { owned: ['orange', 'gold'], equipped: 'gold' },
    green: { owned: ['teal', 'yellow'], equipped: 'factory' },
    yellow: { owned: ['black'], equipped: 'black' },
  },
}

const wallet: ShopWallet = {
  coins: 160,
  owned: [
    { car: 'blue', item: 'chrome' }, { car: 'blue', item: 'metallic' }, { car: 'blue', item: 'neon' },
    { car: 'blue', item: 'streaks' }, { car: 'blue', item: 'smoke' },
  ],
  equipped: { blue: { finish: 'metallic', neon: 'cyan', streaks: 'gold' } },
}

const config: ShopConfig = {
  ...DEFAULT_SHOP_CONFIG,
  listings: DEFAULT_SHOP_CONFIG.listings.map(listing => listing.car === 'blue' && listing.item === 'pearlescent'
    ? { ...listing, featured: true }
    : listing),
}

function cupAward(weekOffset: number, rarity: RacerCardRarity, revealed = true): RacerCardAward {
  const week = PODIUM_CUP_START + weekOffset * DAYS_PER_WEEK
  return { week, car: weeklyCup(week).car, ...RACER_CARD_FEATURES[rarity].preview, revealed }
}

const legendary = cupAward(0, 'Legendary')
const laterTiers: readonly RacerCardRarity[] = ['Super Rare', 'Rare', 'Common']
const racerCards = [legendary, ...laterTiers.map((rarity, index) => cupAward(index + 1, rarity, rarity !== 'Common'))]
const winterLegendary = winterCardOutfit('blue', 'Legendary')
const quests: QuestSnapshot = {
  source: 'cloud', error: null, ledger, shop: wallet, racerCards,
  ownedOutfits: [...racerCards.map(awardOutfit), winterLegendary, winterCardOutfit('green', 'Common'), 'red:s1-legendary'],
  equippedOutfits: { blue: winterLegendary },
  profileAvatarId: 'starter:street-racer',
  vintageSkin: 'owned',
  monsterTruckSkin: 'owned',
}

function garage(tab: 'performance' | 'paint' | 'racers' | 'drift'): HTMLElement {
  let dispose = noop
  const state = menuState()
  const drifting = tab === 'drift'
  const root = createGarageModal(state.preferences.playerBuilds, drifting ? 'green' : 'blue', {
    close: noop, save: () => true, paint: noop, convert: noop, outfit: noop, openStore: noop,
    reactions: { read: () => ({ equipped: DEFAULT_REACTION_LOADOUT, totalXp: 2400, canEdit: true }), save: () => false },
    equip: async () => wallet,
    history: async () => ({ items: [{
      id: 'paint:preview', kind: 'paint-transaction', schemaVersion: 1, sequence: 1, timestamp: NOW,
      type: 'opening-balance', sourceId: 'preview', economyVersion: 1,
      delta: paintDelta(createPaintInventory(), inventory),
    }] }),
    registerCleanup: cleanup => { dispose = cleanup },
  }, { initialPaint: quests, drift: { initial: drifting ? 'drift' : 'race' }, showCards: !drifting, restoreTab: tab === 'paint' ? 'paint' : undefined })
  if (tab === 'performance') activate(root, 'garage-performance-tab')
  return onDispose(root, dispose)
}

function collection(): HTMLElement {
  return createRacerCollectionModal(quests, { close: noop, outfit: noop, revealCard: noop })
}

function garageTuningDraft(): HTMLElement {
  const root = garage('performance')
  activate(root, 'garage-minus-braking')
  return activate(root, 'garage-plus-speed')
}

function shop(item: ShopItemId, startInExchange = false): HTMLElement {
  let dispose = noop
  const root = createShopModal({ car: 'blue', item, ledger, wallet, config, now: NOW, revision: 1, startInExchange }, {
    close: noop, openGarage: noop, testDrive: noop,
    submit: async () => ({ ok: false, message: 'Purchases and exchanges are disabled in the menu preview.' }),
    registerCleanup: cleanup => { dispose = cleanup },
  })
  return onDispose(root, dispose)
}

function shopReview(): HTMLElement {
  const root = activate(shop('pearlescent'), 'shop-buy')
  return activate(root, 'shop-review')
}

export const catalogMenus = {
  'garage-rematch': () => createGarageModal(undefined, 'blue', { close: noop, save: () => false, raceAgain: noop }, { rematch: true }),
  'garage-cup': () => createGarageModal(undefined, 'red', { close: noop, save: () => false }, { rematch: 'weekly-cup-tuned', initialPaint: quests }),
  'garage-reactions': () => activate(garage('performance'), 'garage-reactions-tab'),
  'drift-garage': () => garage('drift'),
  'garage-tune': () => garage('performance'),
  'garage-tune-draft': garageTuningDraft,
  'garage-appearance': () => garage('paint'),
  'garage-racers': () => garage('racers'),
  'garage-paints': () => activate(garage('paint'), 'garage-collection-tab'),
  'garage-paint-history': () => activate(garage('paint'), 'garage-appearance-history'),
  'garage-effect-color': () => activate(garage('paint'), 'garage-color-neon'),
  'racer-collection': collection,
  'racer-collection-season': () => activate(collection(), 'collection-category-season'),
  'racer-card-viewer': () => activate(collection(), `garage-inspect-${awardOutfit(legendary)}`),
  'shop-finishes': () => shop('pearlescent'),
  'shop-effects': () => shop('lightTrails'),
  'shop-exchange': () => shop('pearlescent', true),
  'shop-checkout': () => activate(shop('pearlescent'), 'shop-buy'),
  'shop-review': shopReview,
  avatar: () => createAvatarSelectionModal({ ...menuState(), quests }, noop, noop),
  topper: () => createTopperSelectionModal(menuState(), noop, noop),
} satisfies Record<string, () => HTMLElement>
