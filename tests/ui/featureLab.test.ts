import { planEarlyCupAdvance } from '@/domain/race/cupEarlyAdvance'
import { weeklyPlacementReward, placementRewardForCup } from '@/domain/progression/weeklyPlacementReward'
import { decodeSeasonalQuestFeatures } from '@/domain/progression/seasonalQuest'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { cardRewardReveal, seasonalAvatarReveal } from '@/domain/progression/rewardReveal'
import { CUP_RANKING, decodeCupLeaderboard, PODIUM_CUP_START, WEEKLY_CUP_START, resolveWeeklyCupFromCalendar, weeklyCup } from '@/domain/race/cupLeaderboard'
// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { featureLabCatalog, isFeatureLabSkin, seasonalFeatureRegistry } from '@/domain/progression/featureLab'
import { RED_FURY_CHALLENGE } from '@/domain/progression/liveChallenge'
import { CAR_IDS } from '@/domain/carId'
import { addRandomCans, CAR_PALETTE, PAINT_COLORS, convertPaintCans, createPaintInventory, nextPaintRarity, paintRarity } from '@/domain/progression/carPaint'
import { RACER_CARD_RARITIES, racerCardRarity, racerCardOutfit, decodeRacerCardAwards } from '@/domain/progression/racerCards'
import { MONSTER_TRUCK_SKIN_ID, VEHICLE_SKINS, VEHICLE_SKIN_FEATURES } from '@/domain/progression/vehicleSkins'
import { WEEKLY_EVENTS, compileWeeklyEvents, weeklyCalendar } from '@/domain/race/weeklyEvents'
import { createFeatureLabPanel } from '@/ui/admin/featureLabPanel'
import { menuRacer, racerArtwork, racerPortrait } from '@/presentation/racerArtwork'

it('covers every seasonal skin and racer rarity in the actual lab UI', () => {
  const catalog = featureLabCatalog()
  expect(catalog.cards.map(card => card.id)).toEqual(CAR_IDS.flatMap(car => RACER_CARD_RARITIES.map(rarity => racerCardOutfit(car, rarity))))
  for (const card of catalog.cards) expect(racerCardRarity(card.rank, card.entrants)).toBe(card.rarity)
  expect(catalog.skins.map(skin => skin.id).sort()).toEqual(Object.keys(VEHICLE_SKIN_FEATURES).sort())
  expect(isFeatureLabSkin('fake')).toBe(false)
  expect(isFeatureLabSkin(MONSTER_TRUCK_SKIN_ID)).toBe(true)
  expect(Object.hasOwn(VEHICLE_SKINS, MONSTER_TRUCK_SKIN_ID)).toBe(false)
  const panel = createFeatureLabPanel([])
  expect(panel.textContent).toContain('Monster Truck 1980')
  expect(panel.querySelectorAll('[data-action^="lab-reveal-"]')).toHaveLength(catalog.cards.length)
  for (const event of WEEKLY_EVENTS) {
    expect(panel.textContent).toContain(event.title)
    for (const track of event.trackIds) expect(panel.querySelector(`[data-track-id="${track}"]`)).not.toBeNull()
    if (event.extraReward) expect(isFeatureLabSkin(event.extraReward.skinId)).toBe(true)
  }
  for (const card of catalog.cards) {
    const trigger = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-action^="lab-reveal-"]')).find(control => control.dataset.action === `lab-reveal-${card.id}`)
    if (!trigger) throw new Error(`Missing preview: ${card.id}`)
    trigger.click()
    panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
    expect(panel.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe(card.rarity)
    expect(panel.textContent).toContain('Preview only')
    expect(panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
    panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
    expect(panel.querySelector('.racer-reveal-card')).toBeNull()
  }
})

it('makes the vehicle artwork the lead preview and keeps category and simulation actions explicit', () => {
  const panel = createFeatureLabPanel([])
  const skin = panel.querySelector<HTMLElement>('[data-seasonal-feature^="vehicle-skin:"]')
  const artwork = skin?.querySelector<HTMLImageElement>('.admin-lab-skin-art')
  expect(skin?.querySelector('.admin-lab-skin-artwork')).not.toBeNull()
  expect(artwork?.getAttribute('src')).toMatch(/\.(png|webp|avif)(\?|$)/)
  expect(artwork?.alt).toBeTruthy()
  expect(skin?.querySelector('summary')?.textContent).toBe('Test-drive this skin')
  expect(panel.querySelector<HTMLButtonElement>('[data-action="lab-category-cosmetics"]')?.getAttribute('aria-pressed')).toBe('true')
  const cup = panel.querySelector<HTMLButtonElement>('[data-action^="lab-cup-"]')
  expect(cup?.textContent).toMatch(/^Simulate #/)
  expect(cup?.getAttribute('aria-label')).toContain('Simulate place 1 in ')
})

it('renders every registered seasonal feature, simulates real quest rules and Cup placement', () => {
  const quests = decodeSeasonalQuestFeatures([{ id: 'winter', title: 'Winter', startsAt: 1, endsAt: 100, activity: 'win', target: 2, outfitId: 'blue:winter', rarity: 'Rare' }])
  const panel = createFeatureLabPanel(quests)
  const registered = seasonalFeatureRegistry(quests)
  expect([...panel.querySelectorAll<HTMLElement>('[data-seasonal-feature]')].map(node => node.dataset.seasonalFeature)).toEqual(registered.map(feature => `${feature.kind}:${feature.id}`))
  const control = (action: string) => {
    const item = panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    if (!item) throw new Error(`Missing preview action: ${action}`)
    return item
  }
  expect(panel.textContent).toContain('Normal: 70/20/9/1% · Featured: 68/20/9/3%')
  expect(control('lab-category-cosmetics').getAttribute('aria-pressed')).toBe('true')
  control('lab-category-economy').click()
  expect(control('lab-category-economy').getAttribute('aria-pressed')).toBe('true')
  expect(panel.querySelector<HTMLElement>('[data-lab-category="Cosmetics"]')?.hidden).toBe(true)
  control('lab-boost-yellow').click()
  const boost = panel.querySelector('[data-seasonal-feature="paint-boost:featured-paint"]')
  const yellowRates = boost?.querySelector('table[aria-label="Yellow paint drop rates"]')
  const yellowRare = yellowRates?.querySelector<HTMLProgressElement>('progress[aria-label="Super rare drop chance"]')
  expect(yellowRare?.value).toBe(3)
  expect(boost?.querySelectorAll('progress')).toHaveLength(CAR_IDS.length * 4)
  control('lab-category-events').click()
  const rotation = panel.querySelector('[data-seasonal-feature="weekly-rotation:world-cup-rotation"]')
  const firstWeek = rotation?.textContent
  control('lab-rotation-next').click()
  expect(rotation?.textContent).not.toBe(firstWeek)
  control('lab-rotation-reset').click()
  expect(rotation?.textContent).toBe(firstWeek)
  expect(control('lab-quest-reveal-winter').disabled).toBe(true)
  control('lab-quest-step-winter').click()
  expect(control('lab-quest-reveal-winter').disabled).toBe(true)
  control('lab-quest-step-winter').click()
  expect(control('lab-quest-reveal-winter').disabled).toBe(false)
  control('lab-quest-reveal-winter').click()
  control('racer-reveal-flip').click()
  expect(panel.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Rare')
  expect(panel.querySelector('[data-reward-kind="avatar"]')).not.toBeNull()
  expect(control('racer-reveal-equip').hidden).toBe(true)
  control('racer-reveal-flip').click()
  control('lab-quest-reset-winter').click()
  expect(control('lab-quest-reveal-winter').disabled).toBe(true)
  for (const event of WEEKLY_EVENTS) {
    control(`lab-cup-${event.id}-1`).click()
    control('racer-reveal-flip').click()
    expect(panel.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
    control('racer-reveal-flip').click()
  }
})

it('previews the shared Red Fury live challenge without controls or reward writes', () => {
  const registered = seasonalFeatureRegistry().find(feature => feature.kind === 'live-challenge')
  expect(registered?.id).toBe('red-fury-finish-10')
  expect(registered?.definition).toBe(RED_FURY_CHALLENGE)
  expect(featureLabCatalog().liveChallenges).toContain(RED_FURY_CHALLENGE)

  const panel = createFeatureLabPanel([])
  const preview = panel.querySelector<HTMLElement>('[data-seasonal-feature="live-challenge:red-fury-finish-10"]')
  expect(preview?.textContent).toContain('Red Fury live challenge')
  expect(preview?.textContent).toContain('Finish 10 races in 72 hours')
  expect(preview?.textContent).toContain('Reward: 1 Gold paint')
  expect(preview?.textContent).toContain('Read-only preview')
  expect(preview?.querySelectorAll('button')).toHaveLength(0)
})

it('gives every car and rarity identical card and avatar animation behavior', () => {
  for (const card of featureLabCatalog().cards) {
    const cardReward = cardRewardReveal({ car: card.car, week: PODIUM_CUP_START, rank: card.rank, entrants: card.entrants, revealed: false }, true)
    const avatarReward = seasonalAvatarReveal({ outfitId: `${card.car}:test`, label: 'Test avatar', rarity: card.rarity }, false, true)
    for (const reward of [cardReward, avatarReward]) {
      const reveal = createRewardReveal(reward, () => undefined)
      const art = reveal.querySelector('.racer-reveal-card')
      expect(art?.getAttribute('data-rarity')).toBe(card.rarity)
      expect(art?.getAttribute('data-revealed')).toBe('false')
      reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
      expect(art?.getAttribute('data-instant')).toBe('false')
      expect(art?.getAttribute('data-revealed')).toBe('true')
      expect(reveal.querySelector('.racer-reveal-foil')).not.toBeNull()
      expect(reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
    }
  }
})

it('uses the actual production settlement for every registered special Cup placement', () => {
  for (const event of WEEKLY_EVENTS) {
    const week = Date.parse(`${event.date}T00:00:00Z`) / 86_400_000
    const podium = weeklyPlacementReward(week, 1, 100)
    expect(podium.cardOutfitId).toBe(racerCardOutfit(podium.award.car, 'Legendary'))
    expect(podium.skinId).toBe(event.extraReward?.skinId)
    if (event.extraReward) {
      const { topRank, skinId } = event.extraReward
      expect(weeklyPlacementReward(week, topRank, 100).skinId).toBe(skinId)
      const smallField = weeklyPlacementReward(week, topRank, 4)
      expect(smallField.skinId).toBe(skinId)
      expect(racerCardRarity(smallField.award.rank, smallField.award.entrants)).toBe("Legendary")
      expect(weeklyPlacementReward(week, 4, 4).skinId).toBeUndefined()
      expect(weeklyPlacementReward(week, topRank + 1, 100).skinId).toBeUndefined()
    }
    for (const [rank, rarity] of [[4, 'Super Rare'], [6, 'Rare'], [26, 'Common']] as const) {
      const reward = weeklyPlacementReward(week, rank, 100)
      expect(racerCardRarity(reward.award.rank, reward.award.entrants)).toBe(rarity)
      expect(reward.cardOutfitId).not.toContain('podium-racer')
      expect(reward.skinId).toBeUndefined()
    }
  }
})

it('preserves ranked Cup placement for the seasonal preview and rejects invalid standings', () => {
  const mine = { name: 'Preview player', car: 'blue', points: 30, timeMs: 90000, mine: true }
  const neighbor = { name: 'Preview rival', car: 'red', points: 30, timeMs: 89000, mine: false, rank: 3 }
  const board = { entries: [mine], personalBest: mine, personalRank: 4, totalPlayers: 100,
    neighbors: [neighbor], ranking: CUP_RANKING }
  const decoded = decodeCupLeaderboard(board)
  expect(decoded).toEqual(board)
  if (!decoded?.personalRank || !decoded.totalPlayers) throw new Error('Missing ranked placement')
  const reward = weeklyPlacementReward(PODIUM_CUP_START, decoded.personalRank, decoded.totalPlayers)
  expect(racerCardRarity(reward.award.rank, reward.award.entrants)).toBe('Super Rare')
  expect(reward.cardOutfitId).not.toContain('podium-racer')
  // Two faster times leave both tied finishers on the podium, even with four entrants.
  const tied = weeklyPlacementReward(PODIUM_CUP_START, 3, 4)
  expect(tied.award).toMatchObject({ rank: 3, entrants: 4 })
  expect(tied.cardOutfitId).toBe(racerCardOutfit(tied.award.car, 'Legendary'))
  expect(decodeCupLeaderboard({ ...board, personalRank: 101 })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...board, neighbors: [{ ...neighbor, mine: true }] })).toBeUndefined()
  expect(decodeCupLeaderboard({ ...board, neighbors: undefined })).toBeUndefined()
})


it('previews the actual static leaderboard portrait and rarity for every racer card', () => {
  const panel = createFeatureLabPanel([])
  for (const card of featureLabCatalog().cards) {
    const trigger = [...panel.querySelectorAll<HTMLButtonElement>('[data-action^="lab-reveal-"]')].find(button => button.dataset.action === `lab-reveal-${card.id}`)
    const portrait = trigger?.closest('.racer-collection-card')?.querySelector('.racer-portrait')
    expect(portrait?.getAttribute('data-rarity')).toBe(card.rarity)
    const image = portrait?.querySelector('img')
    expect(image?.getAttribute('src')).toBe(racerPortrait(card.car, card.rarity))
    expect(image?.getAttribute('src')).not.toBe(racerArtwork(card.car, card.rarity))
    expect(portrait?.querySelector('.racer-reveal-foil')).toBeNull()
  }
})

it('previews the standard weekly lineup in order, including rotation wraparound', () => {
  const panel = createFeatureLabPanel([])
  const rotation = panel.querySelector('[data-seasonal-feature="weekly-rotation:world-cup-rotation"]')
  const next = panel.querySelector<HTMLButtonElement>('[data-action="lab-rotation-next"]')
  if (!rotation || !next) throw new Error('Missing weekly rotation preview')
  const tracks = ['official-harbor-grid', 'official-canyon-run', 'official-playroom-clover',
    'official-greenway', 'official-rally-finale']
  const seen = new Set<number>()
  const specialDates = new Set(WEEKLY_EVENTS.map(event => event.date))
  for (let offset = 0; offset < tracks.length * (WEEKLY_EVENTS.length + 1) && seen.size < tracks.length; offset++) {
    const date = new Date((WEEKLY_CUP_START + offset * 7) * 86_400_000).toISOString().slice(0, 10)
    if (!specialDates.has(date)) {
      const expected = [0, 1, 2].map(step => tracks[(offset + step) % tracks.length])
      expect([...rotation.querySelectorAll<HTMLElement>('[data-track-id]')].map(row => row.dataset.trackId)).toEqual(expected)
      seen.add(offset % tracks.length)
    }
    next.click()
  }
  expect(seen.size).toBe(tracks.length)
})

it('rejects invalid quest preview time and target boundaries', () => {
  const event = { id: 'winter', title: 'Winter', startsAt: 1, endsAt: 2, activity: 'win', target: 1, outfitId: 'blue:winter' }
  expect(decodeSeasonalQuestFeatures([event])).toHaveLength(1)
  for (const invalid of [{ endsAt: 1 }, { startsAt: -1 }, { target: 0 }, { target: 1001 }, { title: ' ' }]) {
    expect(() => decodeSeasonalQuestFeatures([{ ...event, ...invalid }])).toThrow('Invalid seasonal event definition')
  }
})

it('keeps the Feature Lab calendar and skin rewards linked to authoritative production definitions', () => {
  const catalog = featureLabCatalog()
  const registered = seasonalFeatureRegistry()
  for (const event of catalog.weeklyEvents) {
    const week = Date.parse(`${event.date}T00:00:00Z`) / 86_400_000
    expect(weeklyCalendar.eventAt(week)).toBe(event)
    expect(registered.find(feature => feature.kind === 'weekly-cup' && feature.id === event.id)?.definition).toBe(event)
    if (!event.extraReward) continue
    const skin = catalog.skins.find(candidate => candidate.id === event.extraReward?.skinId)
    if (!skin) throw new Error(`Missing registered reward skin: ${event.extraReward.skinId}`)
    expect(skin.car).toBe(event.car)
    const wrongCar = CAR_IDS.find(car => car !== skin.car)
    if (!wrongCar) throw new Error('Missing alternate car')
    expect(() => compileWeeklyEvents([{ ...event, car: wrongCar }])).toThrow('Invalid extra podium reward')
  }
})


it('previews non-podium Cup finishers without granting podium rewards', () => {
  const panel = createFeatureLabPanel([])
  const control = (action: string) => {
    const button = panel.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)
    if (!button) throw new Error(`Missing Cup preview control: ${action}`)
    return button
  }
  control('lab-category-events').click()
  for (const event of WEEKLY_EVENTS) {
    const section = panel.querySelector(`[data-seasonal-feature="weekly-cup:${event.id}"]`)
    if (!section) throw new Error(`Missing Cup preview: ${event.id}`)
    for (const [rank, rarity] of [[4, 'Super Rare'], [6, 'Rare'], [26, 'Common']] as const) {
      control(`lab-cup-${event.id}-${rank}`).click()
      expect(section.querySelector('[role="status"]')?.textContent).toBe(`${rarity} card`)
      control('racer-reveal-flip').click()
      expect(panel.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe(rarity)
      expect(control('racer-reveal-equip').hidden).toBe(true)
      control('racer-reveal-flip').click()
    }
  }
})

it('matches every seasonal card preview to the account-wide equipped avatar without changing ownership', () => {
  const panel = createFeatureLabPanel([])
  const cards = featureLabCatalog().cards
  const ownedOutfits = Object.freeze(cards.map(card => card.id))
  for (const card of cards) {
    const trigger = [...panel.querySelectorAll<HTMLButtonElement>('[data-action^="lab-reveal-"]')]
      .find(button => button.dataset.action === `lab-reveal-${card.id}`)
    const image = trigger?.closest('.racer-collection-card')?.querySelector('.racer-collection-art')
    if (!image) throw new Error(`Missing card artwork preview: ${card.id}`)
    const equippedOutfits = Object.freeze({ [card.car]: card.id })
    const progress = Object.freeze({ ownedOutfits, equippedOutfits })
    expect(menuRacer(progress)).toEqual({ car: card.car, artwork: image.getAttribute('src') })
    expect(menuRacer({ ...progress, ownedOutfits: [] })).toBeUndefined()
    expect(menuRacer({ ...progress, equippedOutfits: {} })).toBeUndefined()
    expect(progress.equippedOutfits).toEqual({ [card.car]: card.id })
  }
  expect(ownedOutfits).toEqual(cards.map(card => card.id))
})

it('keeps paint conversions aligned with every featured-car rarity preview without mutating the wallet', () => {
  const panel = createFeatureLabPanel([])
  const boost = panel.querySelector('[data-seasonal-feature="paint-boost:featured-paint"]')
  if (!boost) throw new Error('Missing paint boost preview')
  const inventory = Object.freeze(createPaintInventory(100))
  for (const featured of CAR_IDS) {
    const control = boost.querySelector<HTMLButtonElement>(`[data-action="lab-boost-${featured}"]`)
    if (!control) throw new Error('Missing featured paint control')
    control.click()
    const tables = [...boost.querySelectorAll('table')]
    expect(tables).toHaveLength(CAR_IDS.length)
    for (const [carIndex, car] of CAR_IDS.entries()) {
      const rates = [...(tables[carIndex]?.querySelectorAll('progress') ?? [])]
      expect(rates.map(rate => rate.value)).toEqual(car === featured ? [68, 20, 9, 3] : [70, 20, 9, 1])
      for (const [index, color] of CAR_PALETTE[car].entries()) {
        const target = nextPaintRarity(car, color)
        const converted = convertPaintCans(inventory, car, color, { [car]: { owned: [color], equipped: 'factory' } })
        if (index === rates.length - 1) {
          expect(target).toBeUndefined()
          expect(converted).toBeNull()
          continue
        }
        if (!target) throw new Error('Missing next rarity')
        expect(rates[index + 1]?.getAttribute('aria-label')).toBe(`${paintRarity(car, target)} drop chance`)
        expect(converted).toEqual({ ...inventory, [color]: 90, [target]: 101 })
      }
    }
  }
  expect(inventory).toEqual(createPaintInventory(100))
})

it('previews common paint odds that award the swapped Blue and Green colors', () => {
  const panel = createFeatureLabPanel([])
  const boost = panel.querySelector('[data-seasonal-feature="paint-boost:featured-paint"]')
  if (!boost) throw new Error('Missing paint boost preview')
  for (const [car, expectedColor] of [['blue', 'Lime'], ['green', 'Cyan']] as const) {
    const control = boost.querySelector<HTMLButtonElement>(`[data-action="lab-boost-${car}"]`)
    if (!control) throw new Error(`Missing featured paint control: ${car}`)
    control.click()
    const table = boost.querySelector(`table[aria-label="${car[0]?.toUpperCase()}${car.slice(1)} paint drop rates"]`)
    expect(table?.querySelector('progress')?.value).toBe(68)
    const inventory = addRandomCans(createPaintInventory(), 1, () => 0, car, true)
    const common = CAR_PALETTE[car][0]
    expect(PAINT_COLORS[common].label).toBe(expectedColor)
    expect(inventory[common]).toBe(1)
  }
})

it('keeps the visible rotation preview consistent with explicit resolution of the bundled calendar', () => {
  const panel = createFeatureLabPanel([])
  const rotation = panel.querySelector('[data-seasonal-feature="weekly-rotation:world-cup-rotation"]')
  const next = panel.querySelector<HTMLButtonElement>('[data-action="lab-rotation-next"]')
  if (!rotation || !next) throw new Error('Missing weekly rotation preview')
  const calendar = compileWeeklyEvents(WEEKLY_EVENTS)
  for (let offset = 0; offset < 9; offset++) {
    const cup = resolveWeeklyCupFromCalendar(WEEKLY_CUP_START + offset * 7, calendar)
    expect(rotation.textContent).toContain(cup.title)
    expect(rotation.textContent?.toLowerCase()).toContain(cup.car)
    expect([...rotation.querySelectorAll<HTMLElement>('[data-track-id]')].map(row => row.dataset.trackId)).toEqual(cup.trackIds)
    next.click()
  }
})

it('keeps the remote Cup placement reward compatible with the existing Feature Lab reveal', () => {
  const cup = { ...weeklyCup(WEEKLY_CUP_START), car: 'green' as const,
    reward: 'green:world-cup-racer', podiumReward: 'green:podium-racer' }
  const placement = placementRewardForCup(cup, 1, 100)
  const award = { ...placement.award, cupRevision: 'a'.repeat(64) }
  expect(decodeRacerCardAwards([award])).toEqual([award])
  expect(decodeRacerCardAwards([placement.award])).toBeUndefined()
  expect(decodeRacerCardAwards([{ ...award, cupRevision: 'bad' }])).toBeUndefined()
  expect(placement.cardOutfitId).toBe('green:s1-legendary')
  const preview = createRewardReveal(cardRewardReveal(award, true), () => undefined)
  expect(preview.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
  expect(preview.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
})

it('keeps the seasonal preview reward identity and podium tier after an early Cup advance', () => {
  const previous = weeklyCup(PODIUM_CUP_START), next = weeklyCup(PODIUM_CUP_START + 7)
  const plan = planEarlyCupAdvance({ snapshot: previous, revision: 'a'.repeat(64) },
    { snapshot: next, revision: 'b'.repeat(64) }, previous.startsAt + 86400000)
  expect(plan?.next.endsAt).toBe(next.endsAt)
  const award = placementRewardForCup(previous, 1, 1)
  expect(award).toEqual(weeklyPlacementReward(previous.week, 1, 1))
  expect(award.award).toMatchObject({ week: previous.week, car: previous.car, rank: 1, entrants: 1 })
  const panel = createFeatureLabPanel([])
  panel.querySelector<HTMLButtonElement>('[data-action="lab-category-events"]')?.click()
  expect(panel.querySelector('[data-seasonal-feature="weekly-rotation:world-cup-rotation"]')).not.toBeNull()
})

it('does not register a second podium avatar reward beside the Legendary card', () => {
  const panel = createFeatureLabPanel([])
  expect(panel.querySelector('[data-action^="lab-avatar-"]')).toBeNull()
  expect(panel.querySelector('[data-action="lab-reveal-green:s1-legendary"]')).not.toBeNull()
  expect(menuRacer({ ownedOutfits: ['green:podium-racer'], equippedOutfits: { green: 'green:podium-racer' } }))
    .toEqual({ car: 'green', artwork: racerArtwork('green', 'Legendary') })
})
