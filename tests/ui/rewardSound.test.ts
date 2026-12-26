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
  vi.useRealTimers()
})

it.each([26, 1])('charges, flips and reveals the paired avatar for rank %s once', rank => {
  vi.useFakeTimers()
  const close = vi.fn()
  const root = createRewardReveal(cardReward(rank), close)
  const sounds = mount(root)
  click(root, 'racer-reveal-flip')
  expect(sounds).toEqual(['reward-charge'])
  expect(root.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed).toBe('false')
  vi.advanceTimersByTime(1400)
  expect(sounds).toEqual(['reward-charge', 'reward-flip'])
  expect(root.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed).toBe('true')
  expect(root.querySelector<HTMLElement>('.reward-paired-portrait')?.hidden).toBe(true)
  vi.advanceTimersByTime(550)
  expect(sounds).toEqual(['reward-charge', 'reward-flip', 'reward-avatar'])
  expect(root.querySelector<HTMLElement>('.reward-paired-portrait')?.hidden).toBe(false)
  click(root, 'racer-reveal-flip')
  expect(sounds).toEqual(['reward-charge', 'reward-flip', 'reward-avatar', 'back'])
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
  vi.useFakeTimers()
  const frames: FrameRequestCallback[] = []
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => { frames.push(callback); return frames.length })
  const frame = () => requireFixture(frames.shift())(0)
  const root = createRewardReveal(cardReward(1), vi.fn(), undefined, true)
  const sounds = mount(root)
  frame()
  frame()
  expect(sounds).toEqual(['reward-charge'])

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

it('keeps Cup cards face down until the player taps the reveal button', () => {
  vi.useFakeTimers()
  const close = vi.fn()
  const root = createRewardReveal(cardReward(1), close, undefined, false,
    { fullscreen: true, neutral: false, celebration: true })
  const sounds = mount(root)
  vi.advanceTimersByTime(3000)
  expect(sounds).toEqual([])
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('false')
  expect(root.querySelector('.reward-dismiss')?.textContent).toBe('Tap to reveal')
  expect(root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-skip"]')?.hidden).toBe(true)
  click(root, 'racer-reveal-flip')
  root.click()
  expect(sounds).toEqual(['reward-charge'])
  vi.advanceTimersByTime(2000)
  expect(root.querySelector('.racer-reveal-card')?.getAttribute('data-revealed')).toBe('true')
  expect(close).not.toHaveBeenCalled()
})

it('waits for a tap on an earned seasonal card before celebrating', () => {
  vi.useFakeTimers()
  const close = vi.fn()
  const root = createRewardReveal(winterCardReveal('yellow', 'Legendary', false), close, undefined, false,
    { fullscreen: true, neutral: false, celebration: true })
  const sounds = mount(root)
  const card = requireFixture(root.querySelector<HTMLElement>('.racer-reveal-card'))
  const logo = requireFixture(root.querySelector<HTMLImageElement>('.reward-card-logo'))
  expect(logo.src).toContain('/icons/wheeligans-mark.png')
  expect(card.dataset.revealed).toBe('false')
  vi.advanceTimersByTime(3000)
  expect(sounds).toEqual([])
  card.click()
  expect(sounds).toEqual(['reward-charge'])
  vi.advanceTimersByTime(1400)
  expect(root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-skip"]')?.hidden).toBe(false)
  vi.advanceTimersByTime(550)
  expect(root.querySelector<HTMLButtonElement>('[data-action="racer-reveal-skip"]')?.hidden).toBe(true)
  expect(root.querySelector('.reward-dismiss')?.textContent).toBe('Tap anywhere to continue')
  expect(sounds).toEqual(['reward-charge', 'reward-flip', 'reward-avatar'])
  expect(root.textContent).toContain('Yellow Racer')
  expect(root.textContent).toContain('Card + avatar unlocked')
  root.click()
  expect(close).toHaveBeenCalledOnce()

  const collected = createRewardReveal(winterCardReveal('yellow', 'Legendary', false), vi.fn())
  expect(mount(collected)).toEqual([])
  expect(collected.querySelector<HTMLElement>('.racer-reveal-card')?.dataset.revealed).toBe('true')
  expect(collected.querySelector('[data-action="collection-flip"]')).not.toBeNull()
})

it('cancels scheduled sounds on skip and when the reveal is detached', () => {
  vi.useFakeTimers()
  const root = createRewardReveal(cardReward(1), vi.fn())
  const sounds = mount(root)
  click(root, 'racer-reveal-flip')
  click(root, 'racer-reveal-skip')
  vi.runAllTimers()
  expect(sounds).toEqual(['reward-charge'])
  expect(root.querySelector<HTMLElement>('.reward-paired-portrait')?.hidden).toBe(false)

  const detached = createRewardReveal(cardReward(1), vi.fn())
  const detachedSounds = mount(detached)
  click(detached, 'racer-reveal-flip')
  detached.remove()
  vi.runAllTimers()
  expect(detachedSounds).toEqual(['reward-charge'])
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
