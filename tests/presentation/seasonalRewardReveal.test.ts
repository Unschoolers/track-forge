// @vitest-environment jsdom
import { expect, it } from 'vitest'
import { CAR_IDS } from '@/domain/carId'
import { RACER_CARD_FEATURES, RACER_CARD_RARITIES } from '@/domain/progression/racerCards'
import { cardRewardReveal, seasonalAvatarReveal } from '@/domain/progression/rewardReveal'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { createRewardReveal } from '@/ui/components/racerReveal'

it('keeps card and avatar reveal behavior consistent across cars and rarities', () => {
  for (const car of CAR_IDS) for (const rarity of RACER_CARD_RARITIES) {
    const { rank, entrants } = RACER_CARD_FEATURES[rarity].preview
    const card = cardRewardReveal({ car, week: PODIUM_CUP_START, rank, entrants, revealed: false }, true)
    const avatar = seasonalAvatarReveal({ outfitId: `${car}:test`, label: 'Test avatar', rarity }, false, true)
    for (const reward of [card, avatar]) {
      const reveal = createRewardReveal(reward, () => undefined)
      const visual = reveal.querySelector('.racer-reveal-card')
      expect(visual?.getAttribute('data-rarity')).toBe(rarity)
      expect(visual?.getAttribute('data-revealed')).toBe('false')
      reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-flip"]')?.click()
      expect(visual?.getAttribute('data-instant')).toBe('false')
      expect(visual?.getAttribute('data-revealed')).toBe('true')
      expect(reveal.querySelector('.racer-reveal-foil')).not.toBeNull()
      expect(reveal.querySelector<HTMLButtonElement>('[data-action="racer-reveal-equip"]')?.hidden).toBe(true)
    }
  }
})
