// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import type { CardScene } from '@/domain/contentStudio/cardScenes'
import { newQuestLedger } from '@/domain/progression/quests'
import { awardOutfit } from '@/domain/progression/racerCards'
import { winterCardOutfit, winterCardReveal } from '@/domain/progression/winterCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { readRacerScene } from '@/infrastructure/racerScenes'
import { cardBackgroundUrl } from '@/presentation/cardBackground'
import { applyCupScene } from '@/ui/components/cardScene'
import { createRacerReveal, createRewardReveal } from '@/ui/components/racerReveal'
import { seasonThumbnail, showPublishedFraming } from '@/ui/components/seasonCardScene'
import { createRacerCollectionModal } from '@/ui/modals/racerCollectionModal'
import { requireFixture } from '../fixtures/requireFixture'

vi.mock('@/infrastructure/racerScenes', () => ({ readRacerScene: vi.fn() }))

const racerReward = { id: 'racer', revision: 'a'.repeat(64), label: 'Racer', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
const award = { week: PODIUM_CUP_START, car: 'blue' as const, rank: 2, entrants: 100, revealed: true }
const released = { ...award, racerReward }
const background = { id: 'hearth-at-dusk', revision: 'c'.repeat(64) }
const framing = { x: .125, y: -.25, scale: 1.2 }
const scene = { background, framing }
const image = (node: HTMLElement) => node.style.getPropertyValue('--card-background')
const front = (node: HTMLElement) => requireFixture(node.querySelector<HTMLElement>('.racer-reveal-front'))

afterEach(() => {
  document.body.replaceChildren()
  vi.mocked(readRacerScene).mockReset()
  vi.restoreAllMocks()
})

it('resolves a season override on both faces and the season default on the remaining cards', async () => {
  const id = winterCardOutfit('red', 'Common')
  const mini = seasonThumbnail({ kind: 'card', car: 'blue', rarity: 'Legendary' })
  const root = createRewardReveal(winterCardReveal('red', 'Common', false), vi.fn())
  root.append(mini)
  const back = requireFixture(root.querySelector<HTMLElement>('.racer-reveal-back'))
  showPublishedFraming(root, async () => ({ revision: 2, cards: { [id]: framing }, background: 'circuit', backgrounds: { [id]: background } }))
  await Promise.resolve()
  expect(image(front(root))).toContain(cardBackgroundUrl(background))
  expect(image(back)).toBe(image(front(root)))
  expect(image(mini)).toContain(cardBackgroundUrl('circuit'))
  expect(front(root).style.getPropertyValue('--driver-x')).toBe('12.5%')
  expect(back.style.getPropertyValue('--driver-x')).toBe('')
  showPublishedFraming(root, async () => ({ revision: 3, cards: {} }))
  await Promise.resolve()
  expect(image(front(root))).toContain(cardBackgroundUrl('hearth'))
  expect(image(back)).toBe(image(front(root)))
  expect(front(root).style.getPropertyValue('--driver-x')).toBe('')
})

it('uses the release and rarity for Cup gallery and detail without affecting adjacent season cards', async () => {
  vi.mocked(readRacerScene).mockResolvedValue(scene)
  const snapshot = {
    ledger: newQuestLedger(0), error: null, racerCards: [released],
    ownedOutfits: [awardOutfit(released), winterCardOutfit('blue', 'Common')],
  }
  const modal = createRacerCollectionModal(snapshot, { close: vi.fn(), readCardFraming: async () => ({ revision: 1, cards: {}, background: 'hearth' }) })
  document.body.append(modal)
  const cup = requireFixture(modal.querySelector<HTMLElement>('[data-collection-category="cups"]'))
  const winter = requireFixture(modal.querySelector<HTMLElement>('[data-season-outfit]'))
  await vi.waitFor(() => expect(image(cup)).toContain(cardBackgroundUrl(background)))
  expect(readRacerScene).toHaveBeenCalledExactlyOnceWith(racerReward, 'Legendary')
  expect(cup.style.getPropertyValue('--driver-y')).toBe('-25%')
  expect(image(winter)).toContain(cardBackgroundUrl('hearth'))
  requireFixture(cup.querySelector('button')).click()
  await vi.waitFor(() => expect(image(front(modal))).toBe(image(cup)))
  expect(front(modal).style.getPropertyValue('--driver-scale')).toBe('1.2')
  expect(front(modal).querySelector('img')?.src).toContain(racerReward.revision)
})

it('applies a scene to an unopened reward and leaves the concealed back untouched', async () => {
  vi.mocked(readRacerScene).mockResolvedValue(scene)
  const root = createRacerReveal(award.car, vi.fn(), { ...released, revealed: false })
  document.body.append(root)
  await vi.waitFor(() => expect(image(front(root))).toContain(cardBackgroundUrl(background)))
  expect(front(root).getAttribute('aria-hidden')).toBe('true')
  expect(image(requireFixture(root.querySelector<HTMLElement>('.racer-reveal-back')))).toBe('')
})

it('resets a Studio proof to the original circuit and framing without fetching a live scene', async () => {
  const proof = createRacerReveal(award.car, vi.fn(), released, { neutral: true, fullscreen: true, preview: true })
  document.body.append(proof, createRacerReveal(award.car, vi.fn(), award))
  applyCupScene(proof, scene)
  expect(image(front(proof))).toContain(cardBackgroundUrl(background))
  applyCupScene(proof, {})
  expect(image(front(proof))).toBe('')
  expect(front(proof).style.getPropertyValue('--driver-scale')).toBe('')
  expect(front(proof).hasAttribute('data-driver-framed')).toBe(false)
  await Promise.resolve()
  expect(readRacerScene).not.toHaveBeenCalled()
})

it('discards a late response after the viewer has been removed', async () => {
  let resolve!: (value: CardScene) => void
  const pending = new Promise<CardScene>(complete => { resolve = complete })
  vi.mocked(readRacerScene).mockReturnValue(pending)
  const root = createRacerReveal(award.car, vi.fn(), released)
  document.body.append(root)
  await Promise.resolve()
  expect(readRacerScene).toHaveBeenCalledOnce()
  root.remove()
  resolve(scene)
  await pending
  expect(image(front(root))).toBe('')
})

it('keeps the default Cup layout and the earned driver if the scene service is offline', async () => {
  const failure = new Error('Offline')
  const warning = vi.spyOn(console, 'warn').mockImplementation(() => {})
  vi.mocked(readRacerScene).mockRejectedValue(failure)
  const root = createRacerReveal(award.car, vi.fn(), released)
  document.body.append(root)
  await vi.waitFor(() => expect(warning).toHaveBeenCalledWith('Using bundled Cup card scene.', failure))
  expect(image(front(root))).toBe('')
  expect(front(root).querySelector('img')?.src).toContain(racerReward.revision)
})
