// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { createHomeIdentity } from '@/ui/components/homeIdentity'

const state = {
  preferences: {
    car: 'blue', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true,
    displayName: 'Julien',
    profileAvatarId: 'starter:street-racer',
  },
  career: {
    owner: 'Julien',
    progress: { totalXp: 3300, claimedLevels: [2], mastery: {} },
    readOnly: false,
    error: null,
  },
} satisfies Pick<AppSnapshot, 'preferences' | 'career'>

it('opens the equipped profile and career independently with unclaimed rewards', () => {
  const profile = vi.fn()
  const career = vi.fn()
  const identity = createHomeIdentity(state, { profile, career })
  const portrait = identity.querySelector<HTMLButtonElement>(
    '[data-action="profile"]',
  )
  const shortcut = identity.querySelector<HTMLButtonElement>(
    '[data-action="open-career"]',
  )
  expect(identity.dataset.uiSurface).toBe('dense')
  expect(portrait?.dataset.uiSurface).toBe('artwork')
  expect(shortcut?.classList.contains('tf-menu-action')).toBe(true)
  expect(shortcut?.querySelector('.home-career-chevron')?.getAttribute('aria-hidden')).toBe('true')
  expect(portrait?.querySelector('img')?.getAttribute('src')).toBe(
    starterAvatarArtwork('starter:street-racer'),
  )
  expect(portrait?.getAttribute('aria-label')).toBe('Profile · Julien')
  expect(shortcut?.getAttribute('aria-label')).toBe(
    'Career, level 3, 2 unclaimed rewards',
  )
  expect(
    shortcut
      ?.querySelector('[role="progressbar"]')
      ?.getAttribute('aria-valuenow'),
  ).toBe('0')
  const gift = shortcut?.querySelector('svg.home-identity-claim')
  expect(gift?.getAttribute('aria-hidden')).toBe('true')
  expect(gift?.querySelector('path')).toBeTruthy()
  portrait?.click()
  expect(profile).toHaveBeenCalledOnce()
  expect(career).not.toHaveBeenCalled()
  shortcut?.click()
  expect(career).toHaveBeenCalledOnce()
})

it('uses the guest initial without exposing the equipped account portrait', () => {
  const identity = createHomeIdentity(state, { guest: true, profile: vi.fn() })
  expect(identity.querySelector('.racer-portrait')?.textContent).toBe('G')
  expect(identity.querySelector('img')).toBeNull()
  expect(identity.querySelector('[data-action="open-career"]')).toBeNull()
})

it('hides the claim indicator after all reached rewards are claimed', () => {
  const progress = { totalXp: 1000, claimedLevels: [1], mastery: {} }
  const identity = createHomeIdentity(
    {
      ...state,
      career: { owner: 'Julien', readOnly: false, error: null, progress },
    },
    { career: vi.fn() },
  )
  expect(identity.querySelector('.home-identity-claim')).toBeNull()
  expect(
    identity
      .querySelector('[data-action="open-career"]')
      ?.getAttribute('aria-label'),
  ).toBe('Career, level 1')
})
