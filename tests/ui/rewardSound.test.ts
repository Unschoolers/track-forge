// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { cardRewardReveal } from '@/domain/progression/rewardReveal'
import { winterCardReveal } from '@/domain/progression/winterCards'
import { PODIUM_CUP_START } from '@/domain/race/cupLeaderboard'
import { createRewardReveal } from '@/ui/components/racerReveal'
import { requireFixture } from '../fixtures/requireFixture'

function cardReward(rank: number, preview = false, revealed = false) {
  return cardRewardReveal({ car: 'blue', week: PODIUM_CUP_START, rank, entrants: 100, revealed }, preview)
}

function mount(root: HTMLElement) {
  const host = document.createElement('div')
  const sounds: string[] = []
  root.addEventListener('menu-sound', event => sounds.push((event as CustomEvent<string>).detail))
  host.append(root)
  document.body.append(host)
  return sounds
}

function click(root: HTMLElement, action: string) {
  requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)).click()
}

afterEach(() => {
  document.body.replaceChildren()
  vi.unstubAllGlobals()
})

it.each([[26, 'card-turn'], [1, 'legendary-foil']] as const)('plays the %s placement sound only on the first reveal', (rank, sound) => {
  const close = vi.fn()
  const root = createRewardReveal(cardReward(rank), close)
  const sounds = mount(root)
  click(root, 'racer-reveal-flip')
  expect(sounds).toEqual([sound])
  click(root, 'racer-reveal-flip')
  expect(sounds).toEqual([sound, 'back'])
  expect(close).toHaveBeenCalledOnce()
})

it('keeps skips, previews and already revealed cards silent', () => {
  const skipped = createRewardReveal(cardReward(1), vi.fn())
  const skipSounds = mount(skipped)
  click(skipped, 'racer-reveal-skip')
  expect(skipSounds).toEqual([])

  const preview = createRewardReveal(cardReward(1, true), vi.fn())
  const previewSounds = mount(preview)
  click(preview, 'racer-reveal-flip')
  click(preview, 'racer-reveal-flip')
  expect(previewSounds).toEqual([])

  const collected = createRewardReveal(cardReward(1, false, true), vi.fn())
  expect(mount(collected)).toEqual([])
})

it('plays auto reveals only while attached and does not replay after a skip', () => {
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
  const frame = () => requireFixture(frames.shift())(0)
  const root = createRewardReveal(cardReward(1), vi.fn(), undefined, true)
  const sounds = mount(root)
  frame()
  frame()
  expect(sounds).toEqual(['legendary-foil'])

  const skipped = createRewardReveal(cardReward(26), vi.fn(), undefined, true)
  const skippedSounds = mount(skipped)
  click(skipped, 'racer-reveal-skip')
  frame()
  frame()
  expect(skippedSounds).toEqual([])

  const detached = createRewardReveal(cardReward(1), vi.fn(), undefined, true)
  const detachedSounds = mount(detached)
  detached.remove()
  frame()
  frame()
  expect(detachedSounds).toEqual([])
  expect(detached.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed).toBe('false')
})

it('uses only the paper sound for either side of an inspected Legendary card', () => {
  const root = createRewardReveal(winterCardReveal('blue', 'Legendary', false), vi.fn())
  const sounds = mount(root)
  click(root, 'collection-flip')
  click(root, 'collection-flip')
  expect(sounds).toEqual(['card-turn', 'card-turn'])
  requireFixture(root.querySelector<HTMLElement>('.racer-reveal-stage')).click()
  expect(sounds).toEqual(['card-turn', 'card-turn', 'card-turn'])
})

it('keeps season preview inspection and detached inspection silent', () => {
  const preview = createRewardReveal(winterCardReveal('blue', 'Legendary', true), vi.fn())
  const sounds = mount(preview)
  click(preview, 'collection-flip')
  expect(sounds).toEqual([])

  const detached = createRewardReveal(winterCardReveal('blue', 'Legendary', false), vi.fn())
  const detachedSounds = mount(detached)
  detached.remove()
  click(detached, 'collection-flip')
  expect(detachedSounds).toEqual([])
})
