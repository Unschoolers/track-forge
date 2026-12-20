// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { PAINT_IDS } from '@/domain/progression/carPaint'
import { createPaintRewardReveal } from '@/ui/components/paintRewardReveal'
import { MENU_SOUND_EVENT } from '@/ui/menuSound'

afterEach(() => { document.body.replaceChildren(); vi.unstubAllGlobals() })

it('groups quantities, puts the rarest can in front, and names every car', async () => {
  const close = vi.fn()
  const root = createPaintRewardReveal([
    { color: 'rose', count: 2 }, { color: 'orange', count: 1 },
    { color: 'rose', count: 3 }, { color: 'gold', count: 1 },
  ], close, { source: 'Weekly quest' })
  document.body.append(root)
  await Promise.resolve()
  expect(root.getAttribute('role')).toBe('dialog')
  expect(root.querySelector('.paint-reward-title')?.textContent).toBe('+7 paint cans')
  expect(root.querySelector('.paint-reward-total')?.textContent).toContain('+7 cans')
  expect(root.querySelector('.paint-reward-card[data-front="true"]')?.getAttribute('data-paint-color')).toBe('gold')
  expect(root.querySelector('[data-paint-color="rose"].paint-reward-card')?.textContent).toContain('×5')
  expect(root.querySelector('[data-paint-color="gold"].paint-reward-card')?.textContent).toContain('Red car')
  expect(root.querySelectorAll('.paint-reward-can')).toHaveLength(3)
  expect(root.querySelector('.paint-reward-source')?.textContent).toBe('Weekly quest')
  root.querySelector('h3')?.click()
  root.click()
  expect(close).toHaveBeenCalledTimes(1)
})

it('keeps every grouped receipt even when the fan has reached its visual limit', () => {
  const root = createPaintRewardReveal(PAINT_IDS.map(color => ({ color, count: 1 })), () => {})
  expect(root.querySelectorAll('.paint-reward-card')).toHaveLength(PAINT_IDS.length)
  expect(root.querySelectorAll('.paint-reward-can')).toHaveLength(7)
  expect(root.querySelectorAll('.paint-reward-can[data-front="true"]')).toHaveLength(1)
})

it.each([
  [{ color: 'orange', count: 1 }, { source: 'Daily quest' }, 'paint-pop'],
  [{ color: 'orange', count: 1 }, { source: 'Weekly quest' }, 'paint-jackpot'],
  [{ color: 'gold', count: 1 }, {}, 'paint-jackpot'],
  [{ color: 'orange', count: 10 }, { instant: true }, 'paint-batch'],
] as const)('plays the correct sound only after mounting and skips the menu click', async (reward, options, expected) => {
  const sounds: string[] = []
  const root = createPaintRewardReveal([reward], () => {}, options)
  root.addEventListener(MENU_SOUND_EVENT, event => sounds.push((event as CustomEvent<string>).detail))
  document.body.append(root)
  expect(sounds).toEqual([])
  await Promise.resolve()
  expect(sounds).toEqual([expected])
  const dismiss = root.querySelector<HTMLButtonElement>('[data-action="dismiss-paint-reward"]')
  expect(dismiss?.dataset.skipMenuClick).toBe('true')
  expect(document.activeElement).toBe(dismiss)
  dismiss?.click()
  expect(sounds).toEqual([expected, 'back'])
})

it('keeps detached previews silent and respects reduced motion for particles', async () => {
  vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: true })))
  const root = createPaintRewardReveal([{ color: 'violet', count: 1 }], () => {})
  const sound = vi.fn()
  root.addEventListener(MENU_SOUND_EVENT, sound)
  await Promise.resolve()
  expect(sound).not.toHaveBeenCalled()
  expect(root.querySelector('.reward-particles')?.children).toHaveLength(0)
})
