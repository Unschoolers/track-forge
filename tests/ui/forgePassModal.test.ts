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
    const ready = expectRewardState(modal, 2, 'free', 'ready', 'Spin now')
    expect(ready.matches('button')).toBe(true)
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
    expect(modal.querySelector('[role="status"]')?.textContent).toContain('+1 Gold · red car')
    expect(modal.querySelector('[data-landed="Super rare"]')).toBeTruthy()
    button('forge-next').click()
    expect(modal.querySelector('[data-action^="forge-wheel"]')).toBeNull()
    expect(modal.querySelector('.forge-road [data-paint-color="gold"]')).toBeTruthy()
  })

  it('leaves an unconfirmed spin available for safe retry and never guesses a color', async () => {
    const { spin, modal, button } = fixture()
    spin.mockRejectedValueOnce(new Error('Connection lost'))
    button('forge-wheel-1-founder').click()
    button('forge-spin').click()
    await Promise.resolve()
    expect(modal.textContent).toContain('Connection lost')
    expect(modal.querySelector('[data-landed]')).toBeNull()
    button('forge-spin').click()
    await Promise.resolve()
    expect(spin).toHaveBeenNthCalledWith(2, first)
    expect(modal.querySelector('[data-landed="Super rare"]')).toBeTruthy()
  })

  it('changes an unspent spin to won only after the server confirms it', async () => {
    const { modal, button, spin } = fixture()
    let confirm: ((color: 'gold') => void) | undefined
    const pending = new Promise<'gold'>(resolve => { confirm = resolve })
    spin.mockRejectedValueOnce(new Error('Connection lost')).mockReturnValueOnce(pending)
    expectRewardState(modal, 1, 'founder', 'ready', 'Spin now')
    button('forge-wheel-1-founder').click()
    button('forge-spin').click()
    await Promise.resolve()
    expect(modal.textContent).toContain('Connection lost')
    button('close-dialog').click()
    expectRewardState(modal, 1, 'founder', 'ready', 'Spin now')
    expect(button('forge-wheel').textContent).toContain('1')
    button('forge-wheel-1-founder').click()
    button('forge-spin').click()
    expect(modal.querySelector('[data-landed], [data-paint-color], [data-action="forge-next"]')).toBeNull()
    expect(button('forge-spin').disabled).toBe(true)
    requireFixture(confirm)('gold')
    await pending
    await Promise.resolve()
    button('forge-next').click()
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
    expect(button('forge-wheel-1-founder').disabled).toBe(false)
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
    expect(late.button('forge-wheel-1-founder')).toBeTruthy()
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
  button('close-dialog').click()
  expect(close).toHaveBeenCalledOnce()
  expect(modal.querySelector('[data-action="forge-wheel"]')).toBeNull()
  await pending
  expect(spin).toHaveBeenCalledExactlyOnceWith(first)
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
    expect(button('forge-spin').disabled).toBe(true)
    expect(modal.querySelector('[data-paint-color], [data-landed], [data-action="forge-next"]')).toBeNull()
    button('forge-spin').click()
    requireFixture(stop)()
    await finished
    await Promise.resolve()
    expect(spin).toHaveBeenCalledOnce()
    expect(feedback).toHaveBeenLastCalledWith('confirm')
    expect(disc.dataset.rolling).toBeUndefined()
    expect(disc.dataset.landed).toBe('Super rare')
    expect(modal.querySelector('.forge-odds [data-winner]')?.textContent).toBe('Super rare1.5%')
    expect(button('forge-next').disabled).toBe(false)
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
