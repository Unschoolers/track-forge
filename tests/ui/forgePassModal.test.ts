// @vitest-environment jsdom
import { describe, expect, it, vi } from 'vitest'
import { newQuestLedger, periodIds } from '@/domain/progression/quests'
import { FORGE_PASS, type ForgeProgress } from '@/domain/progression/forgePass'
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

describe('Winter Legends pass', () => {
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
    expect(modal.querySelector('.forge-odds')?.textContent).toContain('Super rare1%3%')
    const play = button('forge-spin')
    play.click()
    play.click()
    expect(play.disabled).toBe(true)
    expect(spin).toHaveBeenCalledExactlyOnceWith(first)
    await Promise.resolve()
    expect(modal.querySelector('[role="status"]')?.textContent).toContain('+1 Gold · Super rare')
    expect(modal.querySelector('[data-landed="gold"]')).toBeTruthy()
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
    expect(modal.querySelector('[data-landed="gold"]')).toBeTruthy()
  })

  it('shows the final reachable day and permits only unspent spins after closing', () => {
    const late = fixture({ now: FORGE_PASS.endsAt - 1 })
    expect(late.modal.textContent).toContain('reach day 2')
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
