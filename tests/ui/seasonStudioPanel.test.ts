// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createSeasonSimulator } from '@/ui/admin/seasonStudio/panel'
import { winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { requireFixture } from '../fixtures/requireFixture'

const action = (id: string) => requireFixture(document.querySelector<HTMLButtonElement>(`[data-action="${id}"]`))
const choose = (value: string) => requireFixture(document.querySelector<HTMLInputElement>(`input[value="${value}"]`)).click()
const close = () => action('close-dialog').click()
let studio: ReturnType<typeof createSeasonSimulator>

function scenario(value: string) {
  const select = requireFixture(studio.element.querySelector('select'))
  select.value = value
  select.dispatchEvent(new Event('change'))
}

beforeEach(() => {
  // jsdom has a dialog element but no native modal lifecycle.
  HTMLDialogElement.prototype.showModal = function () { this.open = true }
  HTMLDialogElement.prototype.close = function () { this.open = false }
  vi.stubGlobal('fetch', vi.fn())
  vi.spyOn(Storage.prototype, 'setItem')
  document.body.innerHTML = '<div id="app"></div>'
  studio = createSeasonSimulator()
  requireFixture(document.getElementById('app')).append(studio.element)
})

afterEach(() => {
  studio.dispose()
  document.body.replaceChildren()
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'showModal')
  Reflect.deleteProperty(HTMLDialogElement.prototype, 'close')
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('uses the authored timeline, rewards, quests and Cup weeks in the isolated simulator', () => {
  const week = 20843
  const free = [...winterSeason.free]
  const first = free[0] ?? null
  free[0] = free[9] ?? null
  free[9] = first
  const season: SeasonDefinition = {
    ...winterSeason, id: '11111111-1111-4111-8111-111111111111', title: 'Harbor Nights',
    startsAt: week * 86_400_000, endsAt: (week + 7) * 86_400_000, weeks: [week], advanced: false, free,
  }
  studio.dispose()
  studio = createSeasonSimulator(undefined, season)
  requireFixture(document.getElementById('app')).replaceChildren(studio.element)
  expect(studio.element.textContent).toContain('Harbor Nights')
  expect(studio.element.textContent).toContain('Day 1 of 7')
  action('season-complete-cup').click()
  expect(action('season-complete-cup').disabled).toBe(true)
  action('season-quests').click()
  expect(document.querySelector('.quest-period:not([hidden])')?.textContent).toContain('any 3 of 5')
  action('quest-period-weekly').click()
  expect(document.querySelector('.quest-period:not([hidden])')?.textContent).toContain('1 level earned this season')
  close()
  action('season-championship-preview').click()
  expect(document.querySelector('dialog')?.textContent).toContain('Harbor Nights Championship')
  expect(document.querySelectorAll('.season-championship-calendar li')).toHaveLength(1)
  close()
  choose('Rewards')
  expect(action('season-reward-1-free').textContent).toContain('Cheeky Snowman')
  expect(studio.element.querySelector('[data-action="season-reward-1-founder"]')).toBeNull()
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('opens the real banner, pass and quest redemption flow with local preferences and inventory', () => {
  action('season-banner').click()
  action('hide-promotion').click()
  action('open-promotion').click()
  expect(document.querySelectorAll('.forge-road [data-state=earned]')).toHaveLength(0)
  action('forge-quests').click()
  expect(document.querySelector('.quests-modal')).toBeTruthy()
  close()
  expect(document.querySelector('.forge-road')).toBeTruthy()
  close()
  action('season-task-build').click()
  expect(action('season-banner').textContent).toContain('Hidden by player')
  action('season-quests').click()
  action('claim-daily-build').click()
  expect(document.querySelectorAll('[data-reward-state=redeemed]')).toHaveLength(1)
  close()
  action('season-next-day').click()
  expect(action('open-forge-pass').textContent).toContain('0/20')
  action('season-reset').click()
  expect(action('season-banner').textContent).toContain('Ready on Home')
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('previews Cup catch-up in isolation and carries the level into the pass and Weekly quests', () => {
  action('season-complete-cup').click()
  expect(action('season-complete-cup').disabled).toBe(true)
  expect(action('open-forge-pass').textContent).toContain('1/20')
  action('season-quests').click()
  action('quest-period-weekly').click()
  expect(document.querySelector('.quest-period:not([hidden])')?.textContent).toContain('1 level earned')
  close()
  action('season-reset').click()
  expect(action('open-forge-pass').textContent).toContain('0/20')
  expect(action('season-complete-cup').disabled).toBe(false)
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('separates unlimited practice from pass spins, including after the season ends', async () => {
  action('season-complete').click()
  choose('Games')
  choose('Super rare')
  action('season-practice').click()
  action('forge-spin').click()
  await Promise.resolve()
  expect(document.querySelector('[data-landed="Super rare"]')).toBeTruthy()
  expect(action('forge-next').textContent).toBe('Spin again')
  close()
  expect(studio.element.querySelector<HTMLInputElement>('.season-game input:checked')?.value).toBe('Super rare')
  expect(action('season-spin').textContent).toContain('(1)')
  choose('Progress')
  scenario('end')
  expect(action('season-complete').disabled).toBe(true)
  choose('Games')
  action('season-spin').click()
  action('forge-spin').click()
  await Promise.resolve()
  action('dismiss-paint-reward').click()
  expect(document.querySelector('.forge-road [data-paint-color]')).toBeTruthy()
  close()
  expect(action('season-spin').disabled).toBe(true)
  expect(fetch).not.toHaveBeenCalled()
})

it('unlocks the entire gallery and previews the matching Legendary artwork and portrait', () => {
  scenario('20')
  expect(action('open-forge-pass').textContent).toContain('30 spins')
  choose('Rewards')
  expect(studio.element.querySelectorAll('[data-earned=true]')).toHaveLength(11)
  expect(studio.element.querySelectorAll('.racer-portrait')).toHaveLength(8)
  expect(studio.element.querySelectorAll('[data-reward=reaction]')).toHaveLength(2)
  action('season-reward-4-founder').click()
  expect(document.querySelector('.racer-reveal img')?.getAttribute('src')).toContain('legendary/blue.webp')
  expect(document.querySelector('dialog .racer-portrait')).toBeTruthy()
  close()
  action('season-reward-20-founder').click()
  expect(document.querySelector('dialog')?.textContent).toContain('Legendary · Green car')
  studio.suspend()
  expect(document.querySelector('dialog')).toBeNull()
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('previews settled championship points and trophy without a cloud account', () => {
  action('season-championship-preview').click()
  expect(document.querySelector('.season-preview')?.textContent).toContain('Season champion')
  expect(document.querySelector('.season-preview')?.textContent).toContain('dropped')
  close()
  expect(document.querySelector('.season-preview')).toBeNull()
})

it('switches pass access for local previews alone and spends only eligible spins in the selected lane', async () => {
  scenario('20')
  expect(studio.element.querySelector('input[value="Advanced"]:checked')).toBeTruthy()
  choose('Regular')
  expect(action('open-forge-pass').textContent).toContain('15 spins')
  choose('Rewards')
  expect(action('season-reward-4-founder').dataset.earned).toBe('false')
  expect(action('season-reward-4-founder').textContent).toContain('Level 4 · Advanced')
  choose('Games')
  expect(action('season-spin').textContent).toContain('(15)')
  action('season-spin').click()
  action('forge-spin').click()
  await Promise.resolve()
  action('dismiss-paint-reward').click()
  close()
  expect(document.querySelectorAll('.forge-road [data-reward-state="won"]')).toHaveLength(1)
  expect(document.querySelectorAll('.forge-road [data-reward-state="won"]:last-child')).toHaveLength(0)
  close()
  expect(action('season-spin').textContent).toContain('(14)')
  choose('Advanced')
  expect(action('season-spin').textContent).toContain('(29)')
  expect(action('open-forge-pass').textContent).toContain('29 spins')
  expect(Storage.prototype.setItem).not.toHaveBeenCalled()
  expect(fetch).not.toHaveBeenCalled()
})

it('displays published artwork without editing or publication controls in a simulated reveal', async () => {
  studio.dispose()
  const read = vi.fn(async () => ({ revision: 4, cards: { 'blue:winter-legends-2026-legendary': { x: .2, y: 0, scale: 1 } } }))
  studio = createSeasonSimulator(read)
  requireFixture(document.getElementById('app')).append(studio.element)
  choose('Rewards')
  action('season-reward-4-founder').click()
  await vi.waitFor(() => expect(document.querySelector<HTMLElement>('dialog [data-season-outfit]')?.style.getPropertyValue('--driver-x')).toBe('20%'))
  expect(document.querySelector('[data-action="season-place"], [data-action="frame-publish"], [data-action="season-background"]')).toBeNull()
  close()
  expect(document.querySelector('dialog')).toBeNull()
  expect(fetch).not.toHaveBeenCalled()
})
