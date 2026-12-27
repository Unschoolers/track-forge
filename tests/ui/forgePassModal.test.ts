import { winterSeason } from '@/domain/progression/seasonDefinition'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { winterCardOutfit } from '@/domain/progression/winterCards'
import { newQuestLedger, periodIds } from '@/domain/progression/quests'
import { FORGE_PASS, type ForgeLane, type ForgeProgress } from '@/domain/progression/forgePass'
import { createForgePassModal, type ForgePassProps } from '@/ui/modals/forgePassModal'
import { requireFixture } from '../fixtures/requireFixture'

const { startsAt: now, id: seasonId } = FORGE_PASS
const progress: ForgeProgress = { seasonId, days: [periodIds(now).daily], spins: [] }
const first = { seasonId, day: 1, lane: 'founder' } as const

function fixture(overrides: Partial<ForgePassProps> = {}) {
  const spin = vi.fn<ForgePassProps['spin']>().mockResolvedValue('gold')
  const quests = vi.fn()
  const close = vi.fn()
  const modal = createForgePassModal({ now, progress, spin, quests, close, daily: newQuestLedger(now).daily, featured: 'red', ...overrides })
  const button = (action: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
  return { modal, spin, quests, close, button }
}

function cell(modal: HTMLElement, day: number, lane: ForgeLane): HTMLElement {
  const row = requireFixture(modal.querySelectorAll('.forge-road .forge-row')[day])
  const slot = requireFixture(row.children[lane === 'free' ? 1 : 2])
  return requireFixture(slot.matches('.forge-cell') ? slot as HTMLElement : slot.querySelector<HTMLElement>('.forge-cell'))
}

const fourLevels: ForgeProgress = {
  seasonId, days: [1, 2, 3, 4], spins: [{ ...first, color: 'gold' }],
}

function expectRewardState(modal: HTMLElement, day: number, lane: ForgeLane, state: string, label: string) {
  const reward = cell(modal, day, lane)
  expect(reward.dataset.rewardState).toBe(state)
  expect(reward.textContent).toContain(label)
  return reward
}

describe('Winter Legends pass', () => {
  it('distinguishes automatic rewards, unspent spins, won paint and locked previews in the same road', () => {
    const { modal, button, spin } = fixture({ progress: fourLevels })
    expect(modal.querySelector('[aria-current="step"] .forge-level')?.textContent).toBe('4')
    expectRewardState(modal, 0, 'founder', 'earned', 'Earned')
    expectRewardState(modal, 1, 'free', 'earned', 'Earned')
    expectRewardState(modal, 4, 'founder', 'earned', 'Earned')
    const won = expectRewardState(modal, 1, 'founder', 'won', 'Won')
    expect(won.textContent).toContain('+1 Gold')
    const ready = expectRewardState(modal, 2, 'free', 'ready', '1 spin')
    expect(ready.matches('button')).toBe(false)
    expect(modal.querySelectorAll('[data-action^=forge-wheel]')).toHaveLength(1)
    expectRewardState(modal, 5, 'founder', 'locked', 'Locked')
    const lockedCard = expectRewardState(modal, 5, 'free', 'locked', 'Locked')
    expect(button('forge-wheel').textContent).toContain('5')
    button('forge-card-5').click()
    expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Common')
    button('close-dialog').click()
    expect(cell(modal, 5, 'free').textContent).toContain(lockedCard.textContent)
    expect(spin).not.toHaveBeenCalled()
  })

  it('marks the automatic sleigh and reaction as earned without presenting them as spins', () => {
    const complete: ForgeProgress = { seasonId, days: Array.from({ length: FORGE_PASS.levels }, (_, index) => index + 1), spins: [] }
    const { modal } = fixture({ progress: complete })
    expectRewardState(modal, 10, 'free', 'earned', 'Earned')
    const sleigh = expectRewardState(modal, FORGE_PASS.levels, 'founder', 'earned', 'Earned')
    expect(sleigh.textContent).toContain("Santa's Sleigh")
    expect(sleigh.querySelector('button')).toBeNull()
  })

  it('shows earned spins as unspent while offline and keeps locked spins distinct', () => {
    const { modal, spin } = fixture({ progress: fourLevels, featured: null })
    const offline = expectRewardState(modal, 2, 'free', 'offline', 'Unspent')
    expect(offline.matches('button')).toBe(false)
    expectRewardState(modal, 5, 'founder', 'locked', 'Locked')
    expectRewardState(modal, 1, 'founder', 'won', '+1 Gold')
    expect(modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    expect(spin).not.toHaveBeenCalled()
  })

  it('shows both reward lanes, next milestone and previews without granting anything', () => {
    const { modal, button, spin, quests, close } = fixture({ progress: undefined })
    expect(modal.querySelectorAll('.forge-card-preview')).toHaveLength(8)
    expect(modal.querySelectorAll('.forge-road .forge-row')).toHaveLength(FORGE_PASS.levels + 1)
    expect(modal.querySelector('[data-state="next"]')?.textContent).toContain('Common')
    expect(modal.textContent).toContain("Santa's Sleigh")
    expect(modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    button('forge-card-4').click()
    expect(modal.querySelector('.racer-reveal-card')?.getAttribute('data-rarity')).toBe('Legendary')
    expect(modal.querySelector('.racer-reveal img')?.getAttribute('src')).toContain('legendary/blue.webp')
    button('close-dialog').click()
    expect(close).not.toHaveBeenCalled()
    expect(spin).not.toHaveBeenCalled()
    button('forge-quests').click()
    expect(quests).toHaveBeenCalledOnce()
  })

  it('checks the server once per spin, shows real paint odds and retains the exact result after going back', async () => {
    const { spin, modal, button } = fixture()
    button('forge-wheel').click()
    expect(Array.from(modal.querySelectorAll('.forge-odds > div'), item => item.textContent))
      .toEqual(['Common69.5%', 'Uncommon20%', 'Rare9%', 'Super rare1.5%'])
    expect(Array.from(modal.querySelectorAll('.forge-wheel-arc'), arc => arc.getAttribute('data-tier')))
      .toEqual(['C', 'U', 'R', 'SR'])
    expect(modal.querySelector('[data-paint-color]')).toBeNull()
    const play = button('forge-spin')
    play.click()
    play.click()
    expect(play.disabled).toBe(true)
    expect(spin).toHaveBeenCalledExactlyOnceWith(first)
    await Promise.resolve()
    expect(modal.querySelector('.forge-wheel-view')).toBeNull()
    const reveal = requireFixture(modal.querySelector<HTMLElement>('.paint-reward-reveal'))
    expect(reveal.dataset.instant).toBe('false')
    expect(reveal.querySelector('.paint-reward-card[data-paint-color="gold"][data-paint-rarity="Super rare"]')?.textContent).toContain('Red car')
    button('dismiss-paint-reward').click()
    expect(modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    expect(modal.querySelector('.forge-road [data-paint-color="gold"]')).toBeTruthy()
  })

  it('leaves an unconfirmed spin available for safe retry and never guesses a color', async () => {
    const { spin, modal, button } = fixture()
    spin.mockRejectedValueOnce(new Error('Connection lost'))
    button('forge-wheel').click()
    button('forge-spin').click()
    await Promise.resolve()
    expect(modal.textContent).toContain('Connection lost')
    expect(modal.querySelector('[data-landed]')).toBeNull()
    button('forge-spin').click()
    await Promise.resolve()
    expect(spin).toHaveBeenNthCalledWith(2, first)
    expect(modal.querySelector('.paint-reward-card[data-paint-color="gold"]')).toBeTruthy()
  })

  it('changes an unspent spin to won only after the server confirms it', async () => {
    const { modal, button, spin } = fixture()
    let confirm: ((color: 'gold') => void) | undefined
    const pending = new Promise<'gold'>(resolve => { confirm = resolve })
    spin.mockRejectedValueOnce(new Error('Connection lost')).mockReturnValueOnce(pending)
    expectRewardState(modal, 1, 'founder', 'ready', '1 spin')
    button('forge-wheel').click()
    button('forge-spin').click()
    await Promise.resolve()
    expect(modal.textContent).toContain('Connection lost')
    button('close-dialog').click()
    expectRewardState(modal, 1, 'founder', 'ready', '1 spin')
    expect(button('forge-wheel').textContent).toContain('1')
    button('forge-wheel').click()
    button('forge-spin').click()
    expect(modal.querySelector('[data-landed], [data-paint-color], [data-action="forge-next"]')).toBeNull()
    expect(button('forge-spin').disabled).toBe(true)
    requireFixture(confirm)('gold')
    await pending
    await Promise.resolve()
    button('dismiss-paint-reward').click()
    const won = expectRewardState(modal, 1, 'founder', 'won', 'Won')
    expect(won.textContent).toContain('+1 Gold')
    expect(modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    expect(spin).toHaveBeenCalledTimes(2)
  })

  it('opens a requested earned spin without consuming it and returns to the pass', () => {
    const { modal, button, spin } = fixture({ initialView: 'wheel' })
    expect(button('forge-spin').disabled).toBe(false)
    button('close-dialog').click()
    expect(modal.querySelector('.forge-road')).toBeTruthy()
    expect(button('forge-wheel').disabled).toBe(false)
    expect(button('forge-level').textContent).toContain('1 / 20')
    expect(spin).not.toHaveBeenCalled()
  })

  it('falls back to the reward road when the wheel is unavailable', () => {
    const unavailable: Partial<ForgePassProps>[] = [
      { initialView: 'wheel', progress: undefined },
      { initialView: 'wheel', progress: { ...progress, seasonId: 'another' } },
      { initialView: 'wheel', featured: null },
      { initialView: 'wheel', progress: { ...progress, spins: [{ ...first, color: 'gold' }] } },
    ]
    for (const overrides of unavailable) {
      const { modal, spin } = fixture(overrides)
      expect(modal.querySelector('.forge-road')).toBeTruthy()
      expect(modal.querySelector('[data-action="forge-spin"]')).toBeNull()
      expect(spin).not.toHaveBeenCalled()
    }
  })

  it('shows Cup-earned levels and permits only unspent spins after closing', () => {
    const late = fixture({ now: FORGE_PASS.endsAt - 1, progress: { ...progress, days: [], cups: [periodIds(now).weekly] } })
    expect(late.modal.textContent).toContain('any 3 of 5 daily quests')
    expect(late.modal.textContent).toContain('Weekly Cup')
    expect(late.modal.querySelector('[aria-label="Level 1 · Earned"]')).toBeTruthy()
    expect(late.button('forge-wheel')).toBeTruthy()
    const ended = fixture({ now: FORGE_PASS.endsAt })
    expect(ended.modal.querySelector('[data-action="forge-quests"]')).toBeNull()
    expect(ended.button('forge-wheel')).toBeTruthy()
    const spent = fixture({ now: FORGE_PASS.endsAt, progress: { ...progress, spins: [{ ...first, color: 'cyan' }] } })
    expect(spent.modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    expect(spent.modal.querySelector('.forge-road')?.textContent).toContain('+1 Lime')
  })
})

it('cannot spend a second spin by navigating back during an in-flight draw', async () => {
  const pending = Promise.resolve('gold' as const)
  const { modal, button, spin, close } = fixture()
  spin.mockReturnValueOnce(pending)
  button('forge-wheel').click()
  button('forge-spin').click()
  expect(button('close-dialog').disabled).toBe(true)
  button('close-dialog').click()
  expect(close).not.toHaveBeenCalled()
  expect(modal.querySelector('[data-action="forge-wheel"]')).toBeNull()
  await pending
  expect(spin).toHaveBeenCalledExactlyOnceWith(first)
  button('dismiss-paint-reward').click()
  expect(button('close-dialog').disabled).toBe(false)
  button('close-dialog').click()
  expect(close).toHaveBeenCalledOnce()
})

it('waits for the wheel to stop before revealing the can or enabling the next action', async () => {
  const feedback = vi.fn()
  const { modal, button, spin } = fixture({ feedback })
  let stop: (() => void) | undefined
  const finished = new Promise<void>(resolve => { stop = resolve })
  document.body.append(modal)
  try {
    button('forge-wheel').click()
    const disc = requireFixture(modal.querySelector<HTMLElement>('.forge-wheel-disc'))
    Object.defineProperty(disc, 'animate', { value: () => ({ finished }) })
    button('forge-spin').click()
    await Promise.resolve()
    expect(disc.dataset.rolling).toBe('true')
    expect(button('close-dialog').disabled).toBe(true)
    expect(button('forge-spin').disabled).toBe(true)
    expect(modal.querySelector('[data-paint-color], [data-landed], [data-action="forge-next"]')).toBeNull()
    button('forge-spin').click()
    requireFixture(stop)()
    await finished
    await Promise.resolve()
    expect(spin).toHaveBeenCalledOnce()
    expect(feedback).not.toHaveBeenCalledWith('confirm')
    expect(disc.dataset.rolling).toBeUndefined()
    expect(disc.dataset.landed).toBe('Super rare')
    await vi.waitFor(() => expect(modal.querySelector('.forge-wheel-view')).toBeNull())
    expect(button('dismiss-paint-reward').disabled).toBe(false)
  } finally {
    modal.remove()
  }
})

it('shares per-card framing between a locked pass thumbnail and preview without enabling Home', async () => {
  const id = winterCardOutfit('blue', 'Legendary')
  const { modal, button, spin } = fixture({
    progress: undefined,
    readCardFraming: async () => ({ revision: 1, cards: { [id]: { x: -.1, y: .125, scale: .9 } } }),
  })
  await Promise.resolve()
  const scene = (level: number) => button(`forge-card-${level}`).querySelector<HTMLElement>('.season-mini')
  expect(scene(1)?.style.getPropertyValue('--driver-scale')).toBe('')
  expect(scene(4)?.style.getPropertyValue('--driver-x')).toBe('-10%')
  button('forge-card-4').click()
  await Promise.resolve()
  const front = modal.querySelector<HTMLElement>('.racer-reveal-front')
  expect(front?.style.getPropertyValue('--driver-scale')).toBe('0.9')
  expect(front?.style.getPropertyValue('--driver-y')).toBe('12.5%')
  expect(button('racer-reveal-equip').hidden).toBe(true)
  button('collection-flip').click()
  expect(modal.querySelector('.season-milestone strong')?.textContent).toBe('Level 4')
  expect(spin).not.toHaveBeenCalled()
})

const fullPass: ForgeProgress = {
  seasonId, days: Array.from({ length: FORGE_PASS.levels }, (_, i) => i + 1), spins: [],
}

it('opens at the current level, jumps back to it and retains the scrolled position when closing a preview', async () => {
  const { modal, button } = fixture({ progress: fourLevels })
  document.body.append(modal)
  try {
    const body = requireFixture(modal.querySelector<HTMLElement>('.modal-body'))
    const row = requireFixture(modal.querySelector<HTMLElement>('[aria-current="step"]'))
    expect(button('forge-level').getAttribute('aria-label')).toContain('current level 4 of 20')
    Object.defineProperty(body, 'clientHeight', { value: 320 })
    row.getBoundingClientRect = () => new DOMRect(0, 600 - body.scrollTop, 360, 80)
    await Promise.resolve()
    expect(body.scrollTop).toBe(480)
    body.scrollTop = 85
    button('forge-card-4').click()
    expect(modal.querySelector('[data-action=forge-level]')).toBeNull()
    button('close-dialog').click()
    expect(body.scrollTop).toBe(85)
    const returned = requireFixture(modal.querySelector<HTMLElement>('[aria-current="step"]'))
    returned.getBoundingClientRect = row.getBoundingClientRect
    button('forge-level').click()
    expect(body.scrollTop).toBe(480)
  } finally {
    modal.remove()
  }
})

it('centers below the pinned artwork and uncovers rewards when tabbing back up the road', async () => {
  const { modal, button } = fixture({ progress: fourLevels })
  document.body.append(modal)
  try {
    const body = requireFixture(modal.querySelector<HTMLElement>('.modal-body'))
    const heading = requireFixture(modal.querySelector<HTMLElement>('.forge-road-heading'))
    const current = requireFixture(modal.querySelector<HTMLElement>('[aria-current="step"]'))
    Object.defineProperty(body, 'clientHeight', { value: 320 })
    Object.defineProperty(heading, 'clientHeight', { value: 100 })
    heading.getBoundingClientRect = () => new DOMRect(0, 0, 360, 100)
    current.getBoundingClientRect = () => new DOMRect(0, 600 - body.scrollTop, 360, 80)
    await Promise.resolve()
    expect(body.scrollTop).toBe(430)
    button('forge-card-4').getBoundingClientRect = current.getBoundingClientRect
    button('forge-card-4').focus()
    expect(body.scrollTop).toBe(430)
    button('forge-card-1').getBoundingClientRect = () => new DOMRect(0, 475 - body.scrollTop, 150, 64)
    button('forge-card-1').focus()
    expect(body.scrollTop).toBe(375)
  } finally {
    modal.remove()
  }
})

it('uses regular access for locked Advanced previews, excluding their spins from the wheel', async () => {
  const priorAdvanced = { ...fullPass, spins: [{ ...first, color: 'rose' as const }] }
  const { modal, button, spin } = fixture({ progress: priorAdvanced, advanced: false })
  expect(modal.dataset.passTier).toBe('regular')
  expect(button('forge-wheel').textContent).toContain('15 spins')
  expectRewardState(modal, 4, 'founder', 'preview', 'Preview')
  expectRewardState(modal, 20, 'founder', 'locked', 'Locked')
  expectRewardState(modal, 1, 'founder', 'locked', 'Locked')
  button('forge-card-4').click()
  expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('Preview')
  button('close-dialog').click()
  button('forge-wheel').click()
  button('forge-spin').click()
  await Promise.resolve()
  expect(spin).toHaveBeenCalledWith(expect.objectContaining({ lane: 'free' }))
  button('dismiss-paint-reward').click()
  expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('14 spins')
})

it('runs Auto sequentially, pauses between rolls, and summarizes after Stop', async () => {
  vi.useFakeTimers()
  try {
    const spin = vi.fn<ForgePassProps['spin']>()
      .mockResolvedValueOnce('rose').mockResolvedValueOnce('lime').mockResolvedValue('teal')
    const { modal, button } = fixture({ progress: fullPass, spin })
    document.body.append(modal)
    button('forge-wheel').click()
    const auto = button('forge-auto')
    expect(auto.disabled).toBe(false)
    auto.click()
    expect(auto.textContent).toContain('Stop')
    expect(spin).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(299)
    expect(spin).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(1)
    expect(spin).toHaveBeenCalledTimes(2)
    auto.click()
    await vi.advanceTimersByTimeAsync(300)
    expect(modal.querySelector('.paint-reward-reveal[data-instant="true"]')).not.toBeNull()
    expect(modal.querySelector('.paint-reward-total')?.textContent).toContain('+2')
    expect(modal.querySelectorAll('.paint-reward-card')).toHaveLength(2)
    expect(spin).toHaveBeenCalledTimes(2)
    button('dismiss-paint-reward').click()
    expect(modal.querySelector('.forge-wheel-view')).toBeTruthy()
    expect(button('forge-auto').textContent).toContain('Auto')
  } finally {
    document.querySelector('.forge-pass')?.remove()
    vi.useRealTimers()
  }
})

it('keeps prior Auto successes in the error summary and retries the remaining spin', async () => {
  vi.useFakeTimers()
  const spin = vi.fn<ForgePassProps['spin']>()
    .mockResolvedValueOnce('rose')
    .mockRejectedValueOnce(new Error('Connection lost'))
    .mockResolvedValueOnce('lime')
  const { modal, button } = fixture({ progress: fullPass, spin })
  document.body.append(modal)
  try {
    button('forge-wheel').click()
    button('forge-auto').click()
    await vi.advanceTimersByTimeAsync(300)
    expect(spin).toHaveBeenCalledTimes(2)
    expect(modal.textContent).toContain('Connection lost')
    expect(modal.querySelector('.paint-reward-card[data-paint-color="rose"]')).not.toBeNull()
    button('dismiss-paint-reward').click()
    button('forge-spin').click()
    await Promise.resolve()
    expect(spin.mock.calls[2]).toEqual(spin.mock.calls[1])
    expect(modal.querySelector('.paint-reward-card[data-paint-color="lime"]')).not.toBeNull()
  } finally {
    vi.useRealTimers()
    modal.remove()
  }
})

it('shows earned and locked background previews without granting or spinning', () => {
  const earned = { kind: 'background', title: 'Winter scene', artwork: 'winter' } as const
  const locked = { kind: 'background', title: 'Circuit scene', artwork: 'circuit' } as const
  const season = { ...winterSeason, welcome: earned, free: winterSeason.free.map((reward, index) => index === 4 ? locked : reward) }
  const { modal, button, spin } = fixture({ season, progress: fourLevels })
  const first = expectRewardState(modal, 0, 'founder', 'earned', 'Winter scene')
  expect(first.querySelector('img')?.getAttribute('src')).toBe(seasonBackgroundUrl('winter'))
  button('forge-background-0-founder').click()
  expect(modal.querySelector('.forge-background-detail img')?.getAttribute('src')).toBe(seasonBackgroundUrl('winter'))
  expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('Earned')
  button('forge-background-back').click()
  const next = expectRewardState(modal, 5, 'free', 'locked', 'Circuit scene')
  expect(next.querySelector('img')?.getAttribute('src')).toBe(seasonBackgroundUrl('circuit'))
  button('forge-background-5-free').click()
  expect(modal.querySelector('.modal-subtitle')?.textContent).toContain('Preview')
  button('close-dialog').click()
  expect(spin).not.toHaveBeenCalled()
})

it('offers only the active Premium pass and keeps pending rewards locked', async () => {
  const season = { ...winterSeason, id: 'd385a48f-5bc8-402e-9bda-38d13a8dcc18', advanced: false }
  const premium = { kind: 'premium', id: 'season', seasonId: season.id, price: '$4.99' } as const
  const offers = vi.fn(async () => [premium, { ...premium, id: 'older', seasonId }, { kind: 'coins', id: 'pack', coins: 100, price: '$1' } as const])
  const buy = vi.fn(async () => 'pending' as const)
  const updated = vi.fn()
  const billing = { client: { offers, buy }, updated }
  const { modal, button, spin } = fixture({ season, progress: { ...progress, seasonId: season.id }, billing })
  document.body.append(modal)
  try {
    await vi.waitFor(() => expect(modal.querySelectorAll('[data-action=billing-buy]')).toHaveLength(1))
    expect(button('billing-buy').textContent).toContain('Unlock Premium · $4.99')
    button('billing-buy').click()
    await vi.waitFor(() => expect(modal.textContent).toContain('Payment pending'))
    expect(buy).toHaveBeenCalledExactlyOnceWith(premium)
    expectRewardState(modal, 1, 'founder', 'locked', 'Locked')
    expect(spin).not.toHaveBeenCalled()
    expect(updated).not.toHaveBeenCalled()
    fixture({ season: { ...season, advanced: true }, billing })
    fixture({ season, now: season.endsAt, billing })
    expect(offers).toHaveBeenCalledOnce()
  } finally {
    modal.remove()
  }
})
