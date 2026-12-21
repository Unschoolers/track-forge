// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { newSeason, winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { newQuestLedger } from '@/domain/progression/quests'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { createSeasonPreviews } from '@/ui/admin/seasonStudio/previews'
import { rewardGallery } from '@/ui/admin/seasonStudio/rewards'
import { SeasonSession } from '@/ui/admin/seasonStudio/session'
import { createForgePassModal } from '@/ui/modals/forgePassModal'
import { requireFixture } from '../fixtures/requireFixture'

const season: SeasonDefinition = {
  ...newSeason('11111111-1111-4111-8111-111111111111'), title: 'Harbor Nights',
  startsAt: Date.UTC(2027, 1, 1), endsAt: Date.UTC(2027, 1, 8), advanced: false,
  welcome: { kind: 'card', car: 'blue', rarity: 'Common' },
  free: Array.from({ length: winterSeason.levels }, (_, index) => index === 1
    ? { kind: 'card', car: 'red', rarity: 'Legendary' } : { kind: 'spin' }),
}

function action(root: HTMLElement, id: string) {
  return requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
}

function pass(enrolled: boolean) {
  return createForgePassModal({ season, now: season.startsAt, daily: newQuestLedger(season.startsAt).daily,
    featured: null, spin: vi.fn(), close: vi.fn(), quests: vi.fn(),
    progress: enrolled ? { seasonId: season.id, days: [], spins: [] } : undefined })
}

it('starts an earned welcome card face down with its authored milestone and existing rarity', () => {
  const modal = pass(true)
  action(modal, 'forge-card-0').click()
  expect(modal.querySelector('.racer-reveal')?.getAttribute('aria-label')).toBe('Harbor Nights card')
  expect(modal.querySelector('.reward-card-back-edition')?.textContent).toBe(season.title)
  expect(modal.querySelector('.reward-celebration-kicker')?.textContent).toBe('Welcome')
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
  expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Common')
})

it('shows the selected release, track and level for a locked card while keeping its registered artwork', () => {
  const modal = pass(false)
  action(modal, 'forge-card-2').click()
  action(modal, 'collection-flip').click()
  expect(modal.querySelector('.racer-reveal-front')?.getAttribute('data-season-outfit')).toBe(winterCardOutfit('red', 'Legendary'))
  expect(modal.querySelector('.season-milestone strong')?.textContent).toBe('Level 2')
  expect(modal.querySelector('.season-milestone span')?.textContent).toBe('Free track')
  expect(modal.querySelector('.season-back-title')?.textContent).toBe(season.title)
  expect(modal.querySelector('.season-dates')?.textContent).toMatch(/Feb 1.*7, 2027/)
  expect(action(modal, 'racer-reveal-equip').hidden).toBe(true)
})

it('shows the authored welcome slot when inspecting a Simulator reward', () => {
  const session = new SeasonSession(undefined, season)
  const previews = createSeasonPreviews(session, vi.fn())
  const show = vi.spyOn(previews, 'show').mockImplementation(vi.fn())
  action(rewardGallery(session.progress, previews), 'season-reward-0-founder').click()
  const overlay = requireFixture(show.mock.calls[0]?.[0])
  action(overlay, 'collection-flip').click()
  expect(overlay.querySelector('.season-back-title')?.textContent).toBe(season.title)
  expect(overlay.querySelector('.season-milestone strong')?.textContent).toBe('Welcome')
  expect(overlay.querySelector('.season-milestone span')?.textContent).toBe('First activity')
  expect(action(overlay, 'racer-reveal-equip').hidden).toBe(true)
  expect(session.progress).toBeUndefined()
})
