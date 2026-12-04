// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { featureLabCatalog, isFeatureLabSkin } from '@/domain/progression/featureLab'
import { CAR_IDS } from '@/domain/carId'
import { RACER_CARD_RARITIES, racerCardRarity, racerCardOutfit } from '@/domain/progression/racerCards'
import { VEHICLE_SKINS } from '@/domain/progression/vehicleSkins'
import { WEEKLY_EVENTS } from '@/domain/race/weeklyEvents'
import { createFeatureLabPanel } from '@/ui/admin/featureLabPanel'

it('covers every seasonal skin and racer rarity in the actual lab UI', () => {
  const catalog = featureLabCatalog()
  expect(catalog.cards.map(card => card.id)).toEqual(CAR_IDS.flatMap(car => RACER_CARD_RARITIES.map(rarity => racerCardOutfit(car, rarity))))
  for (const card of catalog.cards) expect(racerCardRarity(card.rank, card.entrants)).toBe(card.rarity)
  expect(catalog.skins.map(skin => skin.id).sort()).toEqual(Object.keys(VEHICLE_SKINS).sort())
  expect(isFeatureLabSkin('fake')).toBe(false)
  const panel = createFeatureLabPanel([])
  expect(panel.querySelectorAll('[data-action^="lab-reveal-"]')).toHaveLength(catalog.cards.length)
  for (const event of WEEKLY_EVENTS) {
    expect(panel.textContent).toContain(event.title)
    for (const track of event.trackIds) expect(panel.textContent).toContain(track)
    if (event.extraReward) expect(isFeatureLabSkin(event.extraReward.skinId)).toBe(true)
  }
  for (const card of catalog.cards) {
    const trigger = Array.from(panel.querySelectorAll<HTMLButtonElement>('[data-action^="lab-reveal-"]')).find(control => control.dataset.action === 'lab-reveal-' + card.id)
    if (!trigger) throw new Error('Missing preview: ' + card.id)
    trigger.click()
    panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
    expect(panel.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe(card.rarity)
    expect(panel.textContent).toContain('Preview only')
    expect(panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
    panel.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
    expect(panel.querySelector('.racer-reveal-card')).toBeNull()
  }
})
