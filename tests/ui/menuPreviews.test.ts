// @vitest-environment jsdom

import { expect, it } from 'vitest'
import type { AppOverlay } from '@/application/appState'
import { menus } from '../../qa/visual/menus/registry'
import { disposeMenu } from '../../qa/visual/menus/fixtures'

it('provides a direct preview for every player overlay', () => {
  const examples = {
    'drift-tools': 'drift-tools', 'drift-save': 'drift-settings',
    none: 'home', arcade: 'arcade', drift: 'drift', 'drift-garage': 'drift-garage', 'drift-library': 'drift-library', garage: 'garage-tune', 'profile-avatar': 'avatar', 'profile-topper': 'topper',
    'racer-collection': 'racer-collection', inbox: 'inbox', friends: 'friends', promotion: 'season-promotion',
    'forge-pass': 'forge-pass', quests: 'quests-daily', career: 'career-rewards', 'racer-reward': 'cup-racer-reward',
    'account-welcome': 'account-welcome', 'app-exit': 'app-exit', 'track-library': 'library',
    'track-delete': 'track-delete', 'track-name': 'track-name', 'player-name': 'player-name',
    'race-setup': 'race-setup', cup: 'cup-hub', 'track-market': 'discover', 'track-publication': 'track-publication',
    nearby: 'nearby', 'track-share': 'track-share', 'editor-menu': 'editor-menu', 'editor-exit': 'editor-exit',
    options: 'options-controls', pause: 'pause', results: 'results', 'cup-final': 'cup-results',
  } satisfies Record<AppOverlay['type'], string>
  for (const screen of Object.values(examples)) expect(menus.has(screen), screen).toBe(true)
})

it('opens a connected profile directly and discards its expanded account actions when switching', () => {
  const createActions = menus.get('account-actions')
  const createProfile = menus.get('options-account')
  if (!createActions || !createProfile) throw new Error('Missing Profile previews')
  const expanded = createActions()
  expect(expanded.querySelector('[data-action="cloud-account-menu"]')?.getAttribute('aria-expanded')).toBe('true')
  disposeMenu(expanded)
  const profile = createProfile()
  expect(profile.querySelector('[data-action="cloud-account-menu"]')?.getAttribute('aria-expanded')).toBe('false')
  disposeMenu(profile)
})
