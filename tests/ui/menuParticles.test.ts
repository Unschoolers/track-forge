// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createRewardParticles } from '@/ui/components/rewardParticles'
import { MenuParticles } from '@/ui/components/menuParticles'

afterEach(() => {
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('plays bounded non-interactive glints on menu taps, not gameplay or disabled controls', () => {
  vi.useFakeTimers()
  const root = document.createElement('div')
  root.innerHTML = '<section class="home-screen"><button>Menu</button><button disabled>Disabled</button></section><section class="race-hud"><button>Brake</button></section>'
  document.body.append(root)
  const effects = new MenuParticles(root)
  const menu = root.querySelector<HTMLButtonElement>('.home-screen button')
  if (!menu) throw Error('Missing menu control')
  root.querySelector<HTMLButtonElement>('.race-hud button')?.click()
  root.querySelector<HTMLButtonElement>(':disabled')?.click()
  expect(document.querySelector('.menu-particle-layer')).toBeNull()
  for (let i = 0; i < 12; i++) menu.click()
  expect(document.querySelectorAll('[data-particle-kind="tap"]')).toHaveLength(5)
  expect(document.querySelector('.menu-particle-layer')?.getAttribute('aria-hidden')).toBe('true')
  root.replaceChildren()
  expect(document.querySelectorAll('[data-particle-kind="tap"]')).toHaveLength(5)
  vi.advanceTimersByTime(420)
  expect(document.querySelector('.menu-particle-layer')).toBeNull()
  effects.destroy()
})

it('animates redeemed cans and removes all effects on destroy', () => {
  vi.useFakeTimers()
  const root = document.createElement('div')
  root.dataset.graphicsQuality = 'low'
  const effects = new MenuParticles(root)
  effects.redeem({ x: 40, y: 500 }, { x: 100, y: 80 }, 5)
  expect(document.querySelectorAll('.menu-particle-can')).toHaveLength(5)
  expect(document.querySelectorAll('.menu-particle-paint')).toHaveLength(10)
  expect(document.querySelector('.menu-particle-reward-label')?.textContent).toBe('+5')
  effects.destroy()
  expect(document.querySelector('.menu-particle-layer')).toBeNull()
  expect(vi.getTimerCount()).toBe(0)
})

it('does not create particles with reduced motion enabled', () => {
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener: vi.fn(), removeEventListener: vi.fn() }))
  expect(createRewardParticles('gold', 'paint').children).toHaveLength(0)
  const effects = new MenuParticles(document.createElement('div'))
  effects.sparkle({ x: 10, y: 10 })
  effects.redeem({ x: 10, y: 10 }, { x: 20, y: 20 }, 2)
  expect(document.querySelector('.menu-particle-layer')).toBeNull()
  effects.destroy()
})
