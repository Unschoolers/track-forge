import type { PaintHistoryPage } from '@/domain/progression/paintTransaction'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import { requireFixture } from '../fixtures/requireFixture'
import { advanceQuests, claimQuestReward, newQuestLedger } from '@/domain/progression/quests'
// @vitest-environment jsdom

import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { AppController } from '@/application/appController'
import { RaceSession } from '@/application/race/raceSession'
import { BrowserLastRaceRepository } from '@/infrastructure/storage/lastRaceRepository'
import { BrowserStorage } from '@/infrastructure/storage/browserStorage'
import { STORAGE_KEYS } from '@/infrastructure/storage/storageKeys'
import type { AppSnapshot, DriftOverlay } from '@/application/appState'
import type { CloudAccount, CloudProgressPort, CloudSyncInfo, CloudConnectionDiagnostics } from '@/application/progression/cloudProgress'
import { NearbyReactions } from '@/application/multiplayer/nearbyReactions'
import type { Phase } from '@/application/multiplayer/nearbyRaceContracts'
import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import * as trackExport from '@/infrastructure/export/trackExport'
import type { UpdateProvider } from '@/application/updates/updateProvider'
import { createEditorState, reduceEditor } from '@/domain/editor/editorState'
import * as trackDiagnostics from '@/domain/track/trackDiagnostics'
import { asTrackId } from '@/domain/model'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { sprint } from '@/domain/race/driftLayouts'
import {
  DomUiHost,
  type UiRuntime,
} from '@/ui/uiHost'
import { emitMenuSound, skipMenuClick } from '@/ui/menuSound'
import * as publishedRig from '@/infrastructure/publishedRacerRig'
import * as rigPlayback from '@/presentation/racerMotion/layeredRigPlayback'
import { createAppSnapshot, createUiPreferences } from '../fixtures/visualAppSnapshot'
import { createAppUpdates, createUiControllerStub, createUiRuntime } from './uiRuntime'
import { clampDetachedScrollTopForTest } from './domScrollBehavior'

const track = createStarterTrack(asTrackId('starter'), 1)
const preferences = createUiPreferences()

function snapshot(mode: AppSnapshot['mode']): AppSnapshot {
  return createAppSnapshot(track, { mode, preferences })
}

function setup(
  mode: AppSnapshot['mode'] = 'home',
  runtimeOverrides: Partial<UiRuntime> = {},
) {
  const root = document.createElement('div')
  const { subscribe, update } = createAppUpdates()
  const port = createUiControllerStub(() => snapshot(mode), vi.fn(subscribe))
  const runtime = { ...createUiRuntime(), ...runtimeOverrides }
  const geometry = vi.spyOn(runtime.geometry, 'get')
  const host = new DomUiHost(root, port, runtime)
  host.mount()
  return {
    root,
    port,
    host,
    geometry,
    update,
  }
}

describe('DomUiHost', () => {
  it.each([
    { allowed: false, seeded: false, message: 'Friend challenges are unavailable for your account.' },
    { allowed: true, seeded: true, message: 'Choose a personal or downloaded track to challenge a friend.' },
    { allowed: true, seeded: false, message: 'Challenge requires your own saved ghost. Finish a race on this track first.' },
  ])('explains unavailable friend challenges (allowed=$allowed, seeded=$seeded)', async ({ allowed, seeded, message }) => {
    const currentTrack = { ...track, ...(seeded ? { origin: 'seeded' as const } : {}) }
    const state: AppSnapshot = { ...snapshot('home'), currentTrack, tracks: [currentTrack], overlay: { type: 'friends' } }
    const account: CloudAccount = {
      userId: 'player', friendsAllowed: true, trackChallengesAllowed: allowed,
      progress: { ledger: newQuestLedger(0), ownedOutfits: [], equippedOutfits: {}, revision: 1, legacyImported: false },
    }
    const cloudProgress: CloudProgressPort = {
      snapshot: () => account, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
      equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(),
      friends: async () => [{ id: 'friend', name: 'Fwenk', state: 'accepted' }],
      findFriend: vi.fn(), requestFriend: vi.fn(), actOnFriend: vi.fn(), sendTrackChallenge: vi.fn(),
    }
    const root = document.createElement('div')
    const port = createUiControllerStub(() => state)
    const host = new DomUiHost(root, port, { ...createUiRuntime(), cloudProgress })
    host.mount()
    try {
      await vi.waitFor(() => expect(root.querySelector('.friends-list')?.textContent).toContain(message))
      expect(root.querySelector('[data-action^="friend-challenge-"]')).toBeNull()
    } finally { host.destroy() }
  })

  it('keeps the prepared Legendary canvas through the busy and settled Home snapshots after Start', async () => {
    vi.stubGlobal('WebGLRenderingContext', class {})
    vi.stubGlobal('matchMedia', vi.fn(() => ({ matches: false })))
    const key = 'src/assets/avatars/s1-blue-legendary.webp'
    const player = { tap: vi.fn(), dispose: vi.fn(), setPaused: vi.fn(), present: vi.fn(() => true) }
    const load = vi.spyOn(publishedRig, 'loadPublishedRacerRig').mockImplementation(async (_, url) => ({
      pkg: { manifest: { format: 'wheeligans-wheelrig', version: 1, source: {
        key, sha256: 'a'.repeat(64), width: 100, height: 200, image: 'original.webp',
      }, layers: [] }, files: [] },
      artwork: { key, url }, sourceSha256: undefined,
    }))
    const play = vi.spyOn(rigPlayback, 'createRacerRigPlayback').mockResolvedValue(player)
    const { root, host, update } = setup()
    document.body.append(root)
    onTestFinished(() => {
      host.destroy()
      root.remove()
      load.mockRestore()
      play.mockRestore()
      vi.unstubAllGlobals()
    })
    const state = snapshot('home')
    const quests = { ledger: newQuestLedger(0), error: null, ownedOutfits: ['blue:s1-legendary'],
      equippedOutfits: { blue: 'blue:s1-legendary' } }
    update({ ...state, quests })
    await host.homeRacer.prepareStartup()
    const canvas = requireFixture(root.querySelector('.home-racer-motion'))
    const home = requireFixture(root.querySelector('.home-screen'))
    const navigation = requireFixture(root.querySelector('.home-navigation'))
    host.homeRacer.enterGame()
    for (const readOnly of [true, false]) {
      update({ ...state, quests: { ...quests, readOnly } })
      expect(root.querySelector('.home-racer-motion')).toBe(canvas)
      expect(root.querySelector('.home-racer-avatar[data-rig-ready]')).not.toBeNull()
      expect(root.querySelector('.home-screen')).toBe(home)
      expect(root.querySelector('.home-navigation')).toBe(navigation)
    }
    expect(player.present).toHaveBeenCalledTimes(2)
    // An actual identity change still rebuilds the controls and presents the same rig.
    update({ ...state, quests, preferences: { ...state.preferences, displayName: 'New driver' } })
    expect(root.querySelector('.home-screen')).not.toBe(home)
    expect(root.querySelector('[data-action="profile"]')?.getAttribute('aria-label')).toBe('Profile · New driver')
    expect(root.querySelector('.home-racer-motion')).toBe(canvas)
    expect(player.present).toHaveBeenCalledTimes(3)
    expect(load).toHaveBeenCalledOnce()
    expect(play).toHaveBeenCalledOnce()
    expect(player.dispose).not.toHaveBeenCalled()
    update({ ...state, quests, overlay: { type: 'options', returnTo: 'home' } })
    expect(player.dispose).toHaveBeenCalledOnce()
    expect(root.querySelector('.home-racer-motion')).toBeNull()
  })

  it('keeps the mounted Home controls across equivalent startup inventory and Cup updates', () => {
    const { root, host, update } = setup()
    const state = snapshot('home')
    const quests = { ledger: newQuestLedger(0), source: 'cloud' as const, error: null }
    try {
      update({ ...state, quests, weeklyCupMenu: { week: 1, status: 'loading' } })
      const home = requireFixture(root.querySelector('.home-screen'))
      const tracks = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="tracks"]'))
      tracks.click()
      expect(tracks.getAttribute('aria-expanded')).toBe('true')
      update({ ...state, quests: { ...quests, ledger: newQuestLedger(0), readOnly: true, error: 'Synchronizing cloud inventory…' },
        weeklyCupMenu: { week: 1, status: 'unavailable' } })
      expect(root.querySelector('.home-screen')).toBe(home)
      expect(root.querySelector('[data-action="tracks"]')).toBe(tracks)
      expect(tracks.getAttribute('aria-expanded')).toBe('true')
      update({ ...state, quests, preferences: { ...state.preferences, displayName: 'Updated driver' } })
      expect(root.querySelector('.home-screen')).not.toBe(home)
      expect(root.querySelector('[data-action="profile"]')?.getAttribute('aria-label')).toBe('Profile · Updated driver')
    } finally { host.destroy() }
  })

  it('does not reuse Home across an account change or a changed social permission', () => {
    let account: CloudAccount = { userId: 'first', progress: null, inboxAllowed: true }
    let epoch = 1
    const cloudProgress: CloudProgressPort = {
      snapshot: () => account, accountEpoch: () => epoch, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
      equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(),
    }
    const { root, host, update } = setup('home', { cloudProgress })
    const state = snapshot('home')
    try {
      const first = requireFixture(root.querySelector('.home-screen'))
      update(state)
      expect(root.querySelector('.home-screen')).toBe(first)
      account = { ...account, userId: 'second' }
      epoch++
      update(state)
      const second = requireFixture(root.querySelector('.home-screen'))
      expect(second).not.toBe(first)
      account = { ...account, inboxAllowed: false }
      update(state)
      expect(root.querySelector('.home-screen')).not.toBe(second)
      expect(root.querySelector('[data-action="inbox"]')).toBeNull()
    } finally { host.destroy() }
  })

  it('updates the independent Friends shortcut from the shared Home badge and opens Requests', async () => {
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false)
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    const account: CloudAccount = { userId: '123', inboxAllowed: true, friendsAllowed: true, progress: null }
    const inboxBadge = vi.fn(async () => ({ unread: 1, pendingFriendCount: 2 }))
    const cloudProgress: CloudProgressPort = {
      snapshot: () => account, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
      equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(), inboxBadge,
    }
    const { root, port, host } = setup('home', { cloudProgress })
    try {
      const friends = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="friends"]'))
      await vi.waitFor(() => expect(friends.getAttribute('aria-label')).toBe('Friends · 2 requests'))
      expect(root.querySelector('[data-action="inbox"]')?.getAttribute('aria-label')).toBe('Inbox · 1 unread')
      expect(root.querySelector('[data-action="friends"]')).toBe(friends)
      expect(inboxBadge).toHaveBeenCalledTimes(1)
      friends.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-friends', requests: true })
    } finally { host.destroy(); hidden.mockRestore(); online.mockRestore() }
  })

  it('updates the gear sync badge without rebuilding Home and opens Profile for a failure', () => {
    let account: CloudAccount | undefined
    let info: CloudSyncInfo = { enabled: true, busy: false, lastAttempt: null, lastSuccess: null,
      lastError: null, lastResult: null, pendingActivities: 0 }
    const listeners = new Set<() => void>()
    let accountFailure: CloudConnectionDiagnostics['lastAccountFailure']
    let reconnect = false
    const cloudProgress: CloudProgressPort = {
      snapshot: () => account, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
      equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(),
      connectionDiagnostics: () => ({ credentialExpiresAt: null, lastCredentialMs: null,
        lastInventoryReadMs: null, lastInventoryReadAt: null, ...(accountFailure ? { lastAccountFailure: accountFailure } : {}) }),
      requiresReconnect: () => reconnect,
    }
    const { root, port, host, update } = setup('home', {
      cloudProgress, cloudSyncInfo: () => info,
      subscribeCloudSync: listener => { listeners.add(listener); return () => { listeners.delete(listener) } },
    })
    const publish = (change: Partial<CloudSyncInfo>) => {
      info = { ...info, ...change }
      for (const listener of listeners) listener()
    }
    const gear = root.querySelector<HTMLButtonElement>('[data-action="options"]')
    const badge = requireFixture(root.querySelector<HTMLElement>('.home-sync-badge'))
    try {
      expect(badge.hidden).toBe(true)
      publish({ busy: true })
      expect(badge.dataset.status).toBe('connecting')
      expect(badge.hidden).toBe(true)
      expect(gear?.getAttribute('aria-label')).toContain('Connecting')
      account = { userId: 'player', progress: { ledger: newQuestLedger(0), ownedOutfits: [],
        equippedOutfits: {}, revision: 1, legacyImported: false } }
      publish({})
      expect(badge.dataset.status).toBe('syncing')
      expect(badge.hidden).toBe(true)
      publish({ busy: false, lastError: 'Sync failed' })
      expect(badge.textContent).toBe('⚠')
      expect(badge.hidden).toBe(false)
      expect(gear?.getAttribute('aria-label')).toContain('needs attention')
      gear?.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-options', returnTo: 'home', tab: 'profile' })
      publish({ lastError: null, lastSuccess: 1, pendingActivities: 2 })
      expect(badge.dataset.status).toBe('pending')
      expect(badge.hidden).toBe(true)
      publish({ pendingActivities: 0 })
      expect(badge.textContent).toBe('')
      expect(badge.hidden).toBe(true)
      accountFailure = { route: 'inventory', status: 503 }
      publish({})
      expect(badge.textContent).toBe('⚠')
      expect(badge.hidden).toBe(false)
      accountFailure = undefined
      reconnect = true
      publish({})
      expect(badge.textContent).toBe('⚠')
      expect(badge.hidden).toBe(false)
      reconnect = false
      publish({})
      expect(badge.textContent).toBe('')
      expect(badge.hidden).toBe(true)
      expect(root.querySelector('[data-action="options"]')).toBe(gear)
      account = undefined
      publish({ lastSuccess: null })
      expect(badge.hidden).toBe(true)
      update(snapshot('editor'))
      expect(listeners.size).toBe(0)
      update(snapshot('home'))
      expect(listeners.size).toBe(1)
    } finally { host.destroy() }
    expect(listeners.size).toBe(0)
  })

  it('dismisses notices and keeps their ten-second deadlines across paused snapshot updates', () => {
    vi.useFakeTimers()
    const { root, update, host } = setup()
    const state: AppSnapshot = {
      ...snapshot('race'), overlay: { type: 'pause' }, notice: 'Rival ghost unavailable. Racing solo. Your verified time still counts.',
      questCompletion: { count: 1 },
    }
    try {
      update(state)
      const stack = root.querySelector('.toast-stack')
      if (!stack) throw new Error('Missing toast stack')
      const notice = stack.querySelector<HTMLElement>('.toast:not(.toast--quest)')
      const quest = stack.querySelector<HTMLElement>('.toast--quest')
      expect(notice?.getAttribute('role')).toBe('status')
      expect(quest?.textContent).toContain('Quest complete')
      expect(root.querySelector('.pause-modal')?.textContent).not.toContain('Rival ghost unavailable')
      vi.advanceTimersByTime(4000)
      update({ ...state })
      expect(stack.querySelector('.toast--quest')).toBe(quest)
      expect(stack.querySelector('.toast:not(.toast--quest)')).toBe(notice)
      notice?.querySelector<HTMLButtonElement>('button')?.click()
      update({ ...state })
      expect(stack.querySelector('.toast:not(.toast--quest)')).toBeNull()
      vi.advanceTimersByTime(5999)
      expect(stack.querySelector('.toast--quest')).toBe(quest)
      vi.advanceTimersByTime(1)
      expect(stack.querySelector('.toast--quest')).toBeNull()
      update({ ...state })
      expect(stack.querySelector('.toast')).toBeNull()
      update({ ...state, notice: 'New notice.', questCompletion: { count: 2 } })
      expect(stack.querySelector('.toast--quest')?.textContent).toContain('2 quests completed')
      expect(stack.querySelector('.toast:not(.toast--quest)')?.textContent).toBe('New notice.')
      vi.advanceTimersByTime(9999)
      expect(stack.querySelectorAll('.toast')).toHaveLength(2)
      vi.advanceTimersByTime(1)
      expect(stack.querySelector('.toast')).toBeNull()
      update({ ...state, notice: 'New notice.' })
      expect(stack.querySelector('.toast:not(.toast--quest)')).toBeNull()
    } finally {
      host.destroy()
      vi.useRealTimers()
    }
    expect(root.querySelector('.toast')).toBeNull()
  })

  it('keeps both the garage and quest entry points and dialogs available', () => {
    const { root, port, update, host } = setup()
    const state: AppSnapshot = { ...snapshot('home'), quests: { ledger: newQuestLedger(500), error: null, source: 'cloud' } }
    try {
      update(state)
      const garage = root.querySelector<HTMLButtonElement>('[data-action="garage"]')
      const quests = root.querySelector<HTMLButtonElement>('[data-action="quests"]')
      expect(garage).not.toBeNull()
      expect(quests).not.toBeNull()
      garage?.click()
      expect(quests?.closest('[hidden]')).toBeNull()
      quests?.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-garage', returnTo: 'home' })
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'open-quests' })

      update({ ...state, overlay: { type: 'garage', returnTo: 'home' } })
      expect(root.querySelector('.garage-modal')).not.toBeNull()
      update({ ...state, overlay: { type: 'quests', period: 'weekly' } })
      expect(root.querySelector('.quests-modal')).not.toBeNull()
      update(snapshot('home'))
      expect(root.querySelector('[data-action="quests"]')).toBeNull()
    } finally {
      host.destroy()
    }
  })

  it('dispatches a live event claim from the production Quests overlay', () => {
    const { root, port, update, host } = setup()
    const now = Date.now()
    const id = '12345678-1234-4234-8234-123456789abc'
    try {
      update({ ...snapshot('home'), overlay: { type: 'quests' }, quests: { ledger: newQuestLedger(now), error: null, source: 'cloud',
        liveEvents: [{ id, title: 'Red Fury', startsAt: now - 1000, challenge: {
          objective: 'finish', car: 'red', target: 10, durationHours: 72, rewardColor: 'gold', rewardCount: 1,
        }, count: 10, claimed: false }] } })
      const claim = root.querySelector<HTMLButtonElement>(`[data-action="claim-live-event-${id}"]`)
      expect(claim).not.toBeNull()
      claim?.click()
      expect(port.dispatch).toHaveBeenCalledWith({ type: 'claim-live-event', eventId: id })
      expect(root.querySelector('.paint-reward-reveal')).toBeNull()
    } finally { host.destroy() }
  })

  it('celebrates only a committed paint claim, after the modal is rebuilt', () => {
    const { root, port, update, host } = setup()
    const now = Date.UTC(2026, 10, 23)
    const ledger = advanceQuests(newQuestLedger(now), now, { kind: 'build', trackId: 'new' })
    const state: AppSnapshot = { ...snapshot('home'), overlay: { type: 'quests', period: 'daily' }, quests: { ledger, error: null, source: 'cloud' } }
    try {
      update(state)
      vi.mocked(port.dispatch).mockImplementation(command => {
        if (command.type === 'claim-cloud-quests') update({ ...state, quests: { ledger, error: 'Save failed', source: 'cloud' } })
      })
      root.querySelector<HTMLButtonElement>('[data-action="claim-daily-build"]')?.click()
      expect(document.querySelector('[data-particle-kind="redeem"]')).toBeNull()
      expect(root.querySelector('.paint-reward-reveal')).toBeNull()
      vi.mocked(port.dispatch).mockImplementation(command => {
        if (command.type === 'claim-cloud-quests' && command.claims[0]) update({ ...state,
          quests: { ledger: claimQuestReward(ledger, now, command.claims[0], () => .999), error: null, source: 'cloud' },
          questRedemption: [{ color: 'blue', count: 10 }] })
      })
      root.querySelector<HTMLButtonElement>('[data-action="claim-daily-build"]')?.click()
      expect(root.querySelector('[data-action="claim-daily-build"]')).toBeNull()
      expect(root.querySelector('.paint-reward-source')?.textContent).toBe('Daily quest')
      expect(root.querySelector<HTMLElement>('.quests-modal .modal-card')?.inert).toBe(true)
      expect(root.querySelector('.paint-reward-total')?.textContent).toContain('+10')
      const reward = root.querySelector('.paint-reward-card[data-paint-rarity="Super rare"]')
      expect(reward?.textContent).toContain('×10')
      expect(reward?.textContent).toContain('Blue')
      root.querySelector<HTMLButtonElement>('[data-action="dismiss-paint-reward"]')?.click()
      expect(root.querySelector('.paint-reward-reveal')).toBeNull()
      expect(root.querySelector('.quest-periods')).not.toBeNull()
    } finally {
      host.destroy()
    }
    expect(document.querySelector('.menu-particle-layer')).toBeNull()
  })

  it('plays navigation sounds and handles dedicated sounds once', () => {
    const runtime = createUiRuntime()
    const feedback = vi.spyOn(runtime.feedback, 'handle')
    const { root, host, update } = setup('home', runtime)
    try {
      root.querySelector<HTMLButtonElement>('[data-action="garage"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'normal', sound: 'open' })
      update({ ...snapshot('home'), overlay: { type: 'garage', returnTo: 'home' }, quests: { ledger: newQuestLedger(0), error: null } })
      root.querySelector<HTMLButtonElement>('[data-action="garage-collection-tab"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'normal', sound: 'open' })
      root.querySelector<HTMLButtonElement>('[data-action="garage-collection-back"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'normal', sound: 'back' })

      const dedicated = document.createElement('button')
      skipMenuClick(dedicated)
      dedicated.addEventListener('click', () => emitMenuSound(dedicated, 'card-turn'))
      root.append(dedicated)
      feedback.mockClear()
      dedicated.click()
      expect(feedback).toHaveBeenCalledOnce()
      expect(feedback).toHaveBeenCalledWith({ type: 'ui', emphasis: 'normal', sound: 'card-turn' })
    } finally { host.destroy() }
  })

  it('uses semantic action intent for home and legacy modal click feedback', () => {
    const runtime = createUiRuntime()
    const feedback = vi.spyOn(runtime.feedback, 'handle')
    const { root, update, host } = setup('home', runtime)
    try {
      root.querySelector<HTMLButtonElement>('[data-action="race"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'confirm' })

      update({ ...snapshot('race'), overlay: { type: 'pause' } })
      root.querySelector<HTMLButtonElement>('[data-action="resume-race"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'confirm' })
      root.querySelector<HTMLButtonElement>('[data-action="abandon-race"]')?.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'danger' })

      const conflictingLegacyButton = document.createElement('button')
      conflictingLegacyButton.className = 'button button-primary button-danger'
      root.append(conflictingLegacyButton)
      conflictingLegacyButton.click()
      expect(feedback).toHaveBeenLastCalledWith({ type: 'ui', emphasis: 'danger' })
    } finally {
      host.destroy()
      feedback.mockRestore()
    }
  })

  it('updates menu material quality when graphics settings change', () => {
    const { root, update, host } = setup()
    expect(root.dataset.graphicsQuality).toBe('medium')
    update({ ...snapshot('home'), preferences: { ...preferences, graphicsQuality: 'low' } })
    expect(root.dataset.graphicsQuality).toBe('low')
    update({ ...snapshot('home'), preferences: { ...preferences, graphicsQuality: 'high' } })
    expect(root.dataset.graphicsQuality).toBe('high')
    host.destroy()
  })
  it('removes the covered race HUD and restores it for the next run', () => {
    const runtime = createUiRuntime()
    const race = runtime.raceSession.snapshot()
    const raceSnapshot = vi.spyOn(runtime.raceSession, 'snapshot')
    const { root, update, host } = setup('race', runtime)
    try {
      expect(root.querySelector('[data-screen="race"]')).not.toBeNull()
      raceSnapshot.mockReturnValue({ ...race, track, runId: 1,
        setup: { car: 'green', laps: 1, difficulty: 'hard', mode: 'normal' },
        result: { outcome: 'finished', mode: 'normal', trackId: track.id, trackName: track.name,
          playerPlace: 1, playerTime: 40, newRecord: true, standings: [], highScores: [] } })
      update({ ...snapshot('race'), paused: true, overlay: { type: 'results' } })
      expect(root.querySelector('[data-modal="results"]')).not.toBeNull()
      expect(root.querySelector('[data-screen="race"]')).toBeNull()
      raceSnapshot.mockReturnValue({ ...race, runId: 2 })
      update(snapshot('race'))
      expect(root.querySelector('[data-screen="race"]')).not.toBeNull()
      expect(root.querySelector('[data-modal="results"]')).toBeNull()
    } finally { host.destroy() }
  })

  it('exports matching frame and network diagnostics from multiplayer results, not a preparing rematch', async () => {
    let phase: Phase = 'racing'
    const network = { version: 2, race: { round: 3 } }
    const nearby = {
      reactions: new NearbyReactions({
        state: () => ({ phase, role: 'guest', slot: 1, round: 3 }),
        finished: () => true, endpoints: () => ['host'], now: () => 0, send: () => undefined,
      }),
      snapshot: () => ({ phase, role: 'guest', track: track.name }),
      standings: () => [], subscribe: () => () => undefined,
      diagnostics: vi.fn(async () => network),
    } as unknown as NearbyRace
    const runtime = createUiRuntime()
    const original = runtime.raceSession.snapshot()
    vi.spyOn(runtime.raceSession, 'snapshot').mockReturnValue({
      ...original, runId: 7, track,
      setup: { car: 'blue', laps: 2, difficulty: 'normal', mode: 'nearby' },
      result: { outcome: 'finished', mode: 'nearby', trackId: track.id, trackName: track.name,
        playerPlace: 1, playerTime: 42, newRecord: false, standings: [], highScores: [] },
    })
    const performance = { timings: { frames: [[1, 16, 4, 2, 3]] }, device: { buildRun: '42' } }
    const frameDiagnostics = vi.fn(() => performance)
    const save = vi.spyOn(trackExport, 'saveJsonFile').mockResolvedValue(true)
    const { root, update, host } = setup('race', { nearby, ...runtime, frameDiagnostics })
    try {
      update({ ...snapshot('race'), overlay: { type: 'results' } })
      const button = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="nearby-download-diagnostics"]'))
      button.click()
      await vi.waitFor(() => expect(button.disabled).toBe(false))
      expect(save).toHaveBeenCalledTimes(1)
      expect(JSON.parse(requireFixture(save.mock.calls[0])[0].content)).toMatchObject({ ...network, performance })
      expect(frameDiagnostics).toHaveBeenCalledOnce()
      phase = 'preparing'
      button.click()
      await vi.waitFor(() => expect(button.disabled).toBe(false))
      expect(save).toHaveBeenCalledTimes(2)
      expect(JSON.parse(requireFixture(save.mock.calls[1])[0].content)).toMatchObject({ ...network, performance: null })
      expect(frameDiagnostics).toHaveBeenCalledOnce()
    } finally {
      host.destroy()
      save.mockRestore()
    }
  })

  it('reuses diagnostics across chrome updates and recomputes when editor inputs change', () => {
    const analyze = vi.spyOn(trackDiagnostics, 'analyzeTrack')
    const initial = snapshot('editor')
    const root = document.createElement('div')
    const { subscribe, update } = createAppUpdates()
    const port = createUiControllerStub(() => initial, vi.fn(subscribe))
    const runtime = createUiRuntime()
    const geometry = vi.spyOn(runtime.geometry, 'get')
    const host = new DomUiHost(root, port, runtime)
    host.mount()
    expect(analyze).toHaveBeenCalledOnce()
    expect(geometry).toHaveBeenCalledOnce()
    expect(geometry.mock.calls[0]?.[0]).toMatchObject({ points: track.points })
    const firstGeometry = geometry.mock.results[0]?.value

    update({ ...initial, editorUi: { ...initial.editorUi, grid: true } })
    expect(geometry.mock.results.at(-1)?.value).toBe(firstGeometry)
    expect(analyze).toHaveBeenCalledOnce()

    update({ ...initial, editor: { ...initial.editor, trees: [...initial.editor.trees] } })
    expect(geometry.mock.results.at(-1)?.value).toBe(firstGeometry)
    expect(analyze).toHaveBeenCalledTimes(2)
    host.destroy()
    analyze.mockRestore()
  })

  it('keeps the editor DOM and diagnostics stable during point moves, then refreshes on release', () => {
    const { root, host, update, geometry } = setup('editor')
    const initial = snapshot('editor')
    const selected = { ...initial, editorUi: { ...initial.editorUi, tool: 'select' as const, selectedPoint: 2 } }
    const begun = { ...selected, editor: reduceEditor(selected.editor, { type: 'begin-gesture' }) }
    update(begun)
    const screen = root.firstElementChild
    geometry.mockClear()
    const first = { ...begun, editor: reduceEditor(begun.editor, { type: 'move-point', index: 2, point: { x: 120, y: 180 } }) }
    const last = { ...first, editor: reduceEditor(first.editor, { type: 'move-point', index: 2, point: { x: 130, y: 190 } }) }
    update(first)
    update(last)
    expect(root.firstElementChild).toBe(screen)
    expect(geometry).not.toHaveBeenCalled()
    const committed = { ...last, editor: reduceEditor(last.editor, { type: 'end-gesture' }) }
    update(committed)
    expect(root.firstElementChild).not.toBe(screen)
    expect(geometry).toHaveBeenCalledOnce()
    host.destroy()
  })

  it.each([
    { view: 'brush', selected: false, focusVisible: true },
    { view: 'inspector', selected: true, focusVisible: true },
    { view: 'pointer', selected: false, focusVisible: false },
  ])('updates scenery appearance and preserves keyboard focus in the $view case', ({ selected, focusVisible }) => {
    const { root, host, port, update } = setup('editor')
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const initial = snapshot('editor')
    const target = { type: 'prop', index: 0 } as const
    const state: AppSnapshot = {
      ...initial,
      editor: { ...initial.editor, environmentId: 'kids-room', scenery: [{ kind: 'kids-book', x: 0, y: 0 }] },
      editorUi: { ...initial.editorUi, tool: 'tree', sceneryChoice: 'kids-book', selectedScenery: selected ? target : null },
    }
    const next: AppSnapshot = selected ? {
      ...state,
      editor: reduceEditor(state.editor, { type: 'transform-scenery', target, transform: { variant: 3 } }),
    } : { ...state, editorUi: { ...state.editorUi, sceneryVariant: 3 } }
    update(state)
    const selector = '[data-action="scenery-variant-3"]'
    const choice = requireFixture(root.querySelector<HTMLButtonElement>(selector))
    choice.focus()
    // jsdom gives programmatically focused controls keyboard focus styling.
    if (!focusVisible) vi.spyOn(choice, 'matches').mockReturnValue(false)
    vi.mocked(port.dispatch).mockImplementationOnce(() => update(next))
    choice.click()
    const replacement = requireFixture(root.querySelector<HTMLButtonElement>(selector))
    expect(replacement).not.toBe(choice)
    expect(replacement.getAttribute('aria-pressed')).toBe('true')
    expect(document.activeElement).toBe(focusVisible ? replacement : document.body)
  })

  it('keeps keyboard focus on Done while stamping, then in the active brush', () => {
    const { root, host, update } = setup('editor')
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const initial = snapshot('editor')
    const tree = { x: 10, y: 30, variant: 3 } as const
    const editorUi: AppSnapshot['editorUi'] = { ...initial.editorUi, tool: 'tree', sceneryChoice: 'tree' }
    const state = { ...initial, editor: { ...initial.editor, trees: [tree] }, editorUi }
    update({ ...state, editorUi: { ...editorUi, selectedScenery: { type: 'tree', index: 0 } } })
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="scenery-copy"]')).focus()
    const copying = { ...state, editorUi: { ...editorUi, sceneryCopy: tree } }
    update(copying)
    expect(document.activeElement).toBe(root.querySelector('[data-action="scenery-copy-done"]'))
    update({ ...copying, editor: { ...state.editor, trees: [tree, { ...tree, x: 100 }] } })
    expect(document.activeElement).toBe(root.querySelector('[data-action="scenery-copy-done"]'))
    update(state)
    expect(document.activeElement).toBe(root.querySelector('[data-action="scenery-tree"]'))
  })

  it('returns focus to the placement brush after closing the scenery inspector with the keyboard', () => {
    const { root, host, port, update } = setup('editor')
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const initial = snapshot('editor')
    const editorUi: AppSnapshot['editorUi'] = { ...initial.editorUi, tool: 'tree', sceneryChoice: 'tree' }
    update({
      ...initial,
      editor: { ...initial.editor, trees: [{ x: 0, y: 0 }] },
      editorUi: { ...editorUi, selectedScenery: { type: 'tree', index: 0 } },
    })
    const close = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="close-scenery-control"]'))
    close.focus()
    vi.mocked(port.dispatch).mockImplementationOnce(() => update({ ...initial, editorUi }))
    close.click()
    expect(document.activeElement).toBe(root.querySelector('[data-action="scenery-tree"]'))
  })

  it('does not defer a notice or menu during a point drag', () => {
    const { root, host, update } = setup('editor')
    const initial = snapshot('editor')
    const begun = { ...initial, editorUi: { ...initial.editorUi, tool: 'select' as const }, editor: reduceEditor(initial.editor, { type: 'begin-gesture' }) }
    update(begun)
    const moved = { ...begun, editor: reduceEditor(begun.editor, { type: 'move-point', index: 2, point: { x: 120, y: 180 } }) }
    update({ ...moved, notice: 'Road edit rejected' })
    expect(root.textContent).toContain('Road edit rejected')
    update({ ...moved, overlay: { type: 'editor-menu' } })
    expect(root.querySelector('[role="dialog"][aria-label="Editor menu"]')).not.toBeNull()
    host.destroy()
  })

  it('renders semantic home actions and dispatches typed commands', () => {
    const { root, port } = setup()
    const race = root.querySelector<HTMLButtonElement>('[data-action="race"]')
    const editor =
      root.querySelector<HTMLButtonElement>('[data-action="editor"]')

    expect(root.querySelector('h1[aria-label="Wheeligans"]')).toBeNull()
    expect(race?.textContent).toContain('Race')
    root.querySelector<HTMLButtonElement>('[data-action="tracks"]')?.click()
    editor?.click()
    root.querySelector<HTMLButtonElement>('[data-action="home-back"]')?.click()
    race?.click()
    root.querySelector<HTMLButtonElement>('[data-action="home-mode-cup"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="arcade-cup"]')?.click()

    expect(port.dispatch).toHaveBeenNthCalledWith(1, {
      type: 'open-track-library',
      purpose: 'edit',
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(2, {
      type: 'open-track-library',
      purpose: 'race',
    })
    expect(port.dispatch).toHaveBeenNthCalledWith(3, { type: 'open-cup' })
    root.querySelector<HTMLButtonElement>('[data-action="options"]')?.click()
    expect(port.dispatch).toHaveBeenNthCalledWith(4, { type: 'open-options', returnTo: 'home' })
    root.querySelector<HTMLButtonElement>('[data-action="profile"]')?.click()
    expect(port.dispatch).toHaveBeenNthCalledWith(5, { type: 'open-options', returnTo: 'home', tab: 'profile' })
  })

  it('requires a verified update at Home, preserves offline play, and restores the gate on reconnect', async () => {
    const check = vi.fn<UpdateProvider['check']>()
    let resolveCheck: (value: Awaited<ReturnType<UpdateProvider['check']>>) => void = () => { throw new Error('Update resolver not ready') }
    check.mockImplementation(() => new Promise((resolve) => { resolveCheck = resolve }))
    const { root, port, update, host } = setup('home', { updateProvider: { check } })
    const online = vi.spyOn(navigator, 'onLine', 'get').mockReturnValue(true)
    try {
      expect(check).toHaveBeenCalledOnce()
      expect(root.querySelector('[data-required-update]')).toBeNull()
      resolveCheck({
        version: 'android-build-999-1',
        url: 'https://github.com/Unschoolers/track-forge/releases/latest',
        apkUrl: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-999-1/trackforge-debug.apk',
      })
      await vi.waitFor(() => expect(root.querySelector('[data-required-update]')).not.toBeNull())
      expect(root.querySelector('[data-action="close-dialog"]')).toBeNull()
      expect(root.querySelector('[data-action="options-done"]')).toBeNull()
      expect(root.querySelector('[data-action="options"]')).toBeNull()
      document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
      expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'close-overlay' })
      update(snapshot('editor'))
      expect(root.querySelector('[data-required-update]')).toBeNull()
      update(snapshot('home'))
      expect(root.querySelector('[data-required-update]')).not.toBeNull()
      expect(check).toHaveBeenCalledOnce()
      online.mockReturnValue(false)
      window.dispatchEvent(new Event('offline'))
      expect(root.querySelector('[data-required-update]')).toBeNull()
      expect(root.querySelector('[data-action="options"]')).not.toBeNull()
      check.mockResolvedValue({ version: 'android-build-999-1', url: 'https://github.com/Unschoolers/track-forge/releases/latest' })
      online.mockReturnValue(true)
      window.dispatchEvent(new Event('online'))
      expect(root.querySelector('[data-required-update]')).not.toBeNull()
    } finally {
      host.destroy()
      online.mockRestore()
    }
  })

  it('shows Windows Updates and opens the verified EXE download without self-overwriting', async () => {
    const invoke = vi.fn().mockImplementation(async (command: string) => command === 'desktop_distribution' ? 'portable' : undefined)
    vi.stubGlobal('__TAURI__', { core: { invoke } })
    try {
      const { initializeDesktopDistribution } = await import('@/infrastructure/updates/desktopDistribution')
      await initializeDesktopDistribution()
      const { createOptionsModal } = await import('@/ui/modals/optionsModal')
      const frame = createOptionsModal({
        ...snapshot('home'), overlay: { type: 'options', returnTo: 'home', tab: 'updates' },
      }, {
        close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
        previewVolume: vi.fn(), setVolume: vi.fn(),
      }, {
        initialTab: 'updates',
        availableUpdate: {
          version: 'android-build-999-1',
          url: 'https://github.com/Unschoolers/track-forge/releases/latest',
          exeUrl: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-999-1/TrackForge.exe',
        },
      })
      document.body.replaceChildren(frame)
      expect(frame.querySelector('[data-action="options-tab-updates"]')).not.toBeNull()
      expect(frame.querySelector('[data-action="check-updates"]')).not.toBeNull()
      expect(frame.textContent).toContain('close Wheeligans')
      expect(frame.querySelector('[data-action="download-update"]')).toBeNull()
      frame.querySelector<HTMLButtonElement>('[data-action="download-windows-update"]')?.click()
      await vi.waitFor(() => expect(invoke).toHaveBeenCalledWith('desktop_download_update', {
        tag: 'android-build-999-1',
      }))
    } finally {
      vi.unstubAllGlobals()
      document.body.replaceChildren()
    }
  })

  it('keeps Home clean when no newer release is available', async () => {
    const check = vi.fn<UpdateProvider['check']>().mockResolvedValue(null)
    const { root, host } = setup('home', { updateProvider: { check } })
    try {
      await vi.waitFor(() => expect(check).toHaveBeenCalledOnce())
      await Promise.resolve()
      expect(root.querySelector('[data-action="open-updates"]')).toBeNull()
    } finally { host.destroy() }
  })

  it('reports update check errors without incorrectly displaying an update', async () => {
    const error = new Error('Network offline')
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {})
    try {
      const { root, host } = setup('home', {
        updateProvider: { check: vi.fn<UpdateProvider['check']>().mockRejectedValue(error) },
      })
      try {
        await vi.waitFor(() => expect(spy).toHaveBeenCalledWith('Track Forge automatic update check failed:', error))
        expect(root.querySelector('[data-action="open-updates"]')).toBeNull()
      } finally { host.destroy() }
    } finally {
      spy.mockRestore()
    }
  })

  it('updates to editor and race layouts without remounting the host', () => {
    const { root, port, update } = setup()
    update({ ...snapshot('editor'), notice: 'Close the circuit' })
    expect(root.querySelector('[data-screen="editor"]')).not.toBeNull()
    expect(root.querySelector('[role="status"]')?.textContent).toBe(
      'Close the circuit',
    )
    expect(root.querySelectorAll('[data-tool]').length).toBeGreaterThan(4)

    root.querySelector<HTMLButtonElement>('[data-tool="paint"]')?.click()
    root
      .querySelector<HTMLButtonElement>('[data-surface="mixed"]')
      ?.click()
    root.querySelector<HTMLButtonElement>('[data-action="fit-track"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="expand-track"]')?.click()

    expect(root.querySelector('[data-tool="draw"]')?.classList).toContain(
      'active',
    )
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-tool',
      tool: 'paint',
    })
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-surface',
      surface: 'mixed',
    })
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'request-editor-camera',
      action: 'fit',
    })
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor',
      command: { type: 'expand', factor: 2 },
    })

    update(snapshot('race'))
    expect(root.querySelector('[data-screen="race"]')).not.toBeNull()
    expect(root.querySelector('[aria-label="Brake"]')).not.toBeNull()
  })

  it('offers explicit Save, Save As, Discard and Cancel actions when leaving editor', () => {
    const { root, port, update } = setup('editor')
    update({ ...snapshot('editor'), overlay: { type: 'editor-exit' } })
    expect(root.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('Unsaved track changes')
    update({ ...snapshot('editor'), overlay: { type: 'editor-exit' }, notice: 'Save unavailable.' })
    expect(root.querySelector('[role="alert"]')?.textContent).toBe('Save unavailable.')
    expect(root.querySelector('.toast')).toBeNull()

    root.querySelector<HTMLButtonElement>('[data-action="editor-exit-save"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="editor-exit-save-as"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="editor-exit-discard"]')?.click()
    root.querySelector<HTMLButtonElement>('[data-action="editor-exit-cancel"]')?.click()
    expect(vi.mocked(port.dispatch).mock.calls.map(([command]) => command)).toEqual([
      { type: 'resolve-editor-exit', choice: 'save' },
      { type: 'resolve-editor-exit', choice: 'save-as' },
      { type: 'resolve-editor-exit', choice: 'discard' },
      { type: 'resolve-editor-exit', choice: 'cancel' },
    ])

    update({ ...snapshot('editor'), overlay: {
      type: 'track-name', purpose: 'save-as', returnTo: { type: 'editor-exit' },
    } })
    const input = root.querySelector<HTMLInputElement>('#track-name-input')
    expect(input?.value).toBe('Starter Circuit Copy')
    if (!input) throw new Error('Missing Save As name input')
    input.value = 'My new circuit'
    root.querySelector<HTMLButtonElement>('[data-action="save-name"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'save-as-track', name: 'My new circuit' })
  })

  it('unsubscribes and removes UI on destroy', () => {
    const { root, host, port } = setup()
    host.destroy()
    expect(root.childElementCount).toBe(0)
    expect(port.subscribe).toHaveBeenCalledOnce()
  })

  it('preserves lobby scroll, diagnostics disclosure and a pending export across roster refreshes', async () => {
    const restoreScrollBehavior = clampDetachedScrollTopForTest()
    const proposed = createStarterTrack(asTrackId('nearby-proposed'), 2)
    const lobby = {
      phase: 'lobby', purpose: 'race', role: 'guest', track: proposed.name,
      lobbyTrack: proposed, lighting: 'night', laps: 2, localCar: 'red',
      localReady: false, unlockPending: false, readyPending: false,
      lobbyPlayers: [{ slot: 0, car: 'green', name: 'Host', accepted: false, choice: 0 },
        { slot: 1, car: 'red', name: 'Guest', accepted: false, choice: 0 }],
    }
    let finishDiagnostics!: (report: Record<string, unknown>) => void
    const nearby = {
      snapshot: () => lobby, localSlot: () => 1,
      selectLobbyCar: vi.fn(), setLobbyReady: vi.fn(),
      diagnostics: vi.fn(() => new Promise<Record<string, unknown>>(resolve => { finishDiagnostics = resolve })),
    } as unknown as NearbyRace
    const save = vi.spyOn(trackExport, 'saveJsonFile').mockResolvedValue(true)
    const { root, update, host, geometry } = setup('home', { nearby })
    document.body.append(root)
    try {
      const overlay = { ...snapshot('home'), overlay: { type: 'nearby' as const } }
      update(overlay)
      expect(geometry).toHaveBeenLastCalledWith(proposed)
      const preview = root.querySelector<HTMLCanvasElement>('.race-flyover')
      expect(preview?.dataset.car).toBe('red')
      expect(preview?.dataset.lighting).toBe('night')
      expect(preview?.getAttribute('aria-label')).toContain(proposed.name)
      const diagnostics = root.querySelector<HTMLDetailsElement>('.nearby-lobby-diagnostics')
      const body = root.querySelector<HTMLElement>('.nearby-lobby-modal .modal-body')
      if (!diagnostics || !body) throw new Error('Missing lobby diagnostics or body')
      diagnostics.open = true
      body.scrollTop = 80
      const download = root.querySelector<HTMLButtonElement>('[data-action="nearby-download-diagnostics"]')
      if (!download) throw new Error('Missing nearby diagnostics download action')
      download.click()
      expect(download.disabled).toBe(true)
      update(overlay)
      expect(root.querySelector('.nearby-lobby-diagnostics')).toBe(diagnostics)
      expect(diagnostics.open).toBe(true)
      expect(root.querySelector('.nearby-lobby-modal .modal-body')?.scrollTop).toBe(80)
      expect(root.querySelector('[data-action="nearby-download-diagnostics"]')).toBe(download)
      expect(download.disabled).toBe(true)
      finishDiagnostics({ version: 2 })
      await vi.waitFor(() => expect(download.disabled).toBe(false))
      expect(download.parentElement?.textContent).toContain('Diagnostic report saved.')
      requireFixture(lobby.lobbyPlayers[0]).accepted = true
      update(overlay)
      expect(root.querySelector('.race-flyover')).toBe(preview)
      expect(root.querySelector('.nearby-lobby-count')?.textContent).toBe('1/2 READY')
      lobby.localReady = true
      lobby.readyPending = true
      update(overlay)
      expect(root.querySelector('.race-flyover')).toBe(preview)
      lobby.localCar = 'blue'
      update(overlay)
      expect(root.querySelector('.race-flyover')).toBe(preview)
      expect(root.querySelector<HTMLCanvasElement>('.race-flyover')?.dataset.car).toBe('blue')
      const bluePreview = root.querySelector('.race-flyover')
      lobby.lighting = 'day'
      update(overlay)
      expect(root.querySelector('.race-flyover')).toBe(bluePreview)
      expect(root.querySelector<HTMLCanvasElement>('.race-flyover')?.dataset.lighting).toBe('day')
      const nextTrack = createStarterTrack(asTrackId('nearby-next'), 3)
      lobby.lobbyTrack = nextTrack
      update(overlay)
      expect(root.querySelector('.race-flyover')).not.toBe(bluePreview)
      expect(root.querySelector('.race-flyover')?.getAttribute('aria-label')).toContain(nextTrack.name)
      update(snapshot('home'))
      expect(root.querySelector('.race-flyover')).toBeNull()
    } finally {
      host.destroy()
      root.remove()
      restoreScrollBehavior()
      save.mockRestore()
    }
  })

  it('restores a storm race from storage and starts it with the same choices and a valid grid', () => {
    const startController = () => {
      const runtime = createUiRuntime()
      const scoreStore = { forTrack: () => [], record: vi.fn(), removeTrack: vi.fn() }
      const raceSession = new RaceSession({
        scoreStore, geometry: runtime.geometry, feedback: runtime.feedback, random: { next: () => 0.5 },
      })
      const controller = new AppController({
        scoreStore, geometry: runtime.geometry, raceSession,
        trackStore: { list: () => [], find: () => undefined, save: vi.fn(), remove: vi.fn() },
        preferencesStore: { load: () => preferences, save: () => true },
        lastRaceStore: new BrowserLastRaceRepository(new BrowserStorage()),
      })
      return { controller, runtime: { ...runtime, raceSession } }
    }
    const settings = { car: 'red', difficulty: 'hard', laps: 3, mode: 'normal', lighting: 'night', weather: 'thunderstorm' } as const
    localStorage.removeItem(STORAGE_KEYS.lastRace)
    onTestFinished(() => localStorage.removeItem(STORAGE_KEYS.lastRace))
    const first = startController()
    try {
      first.controller.dispatch({ type: 'select-track-for-race', id: asTrackId('official-harbor-grid') })
      first.controller.dispatch({ type: 'set-preferences', preferences: { ...preferences, car: settings.car, difficulty: settings.difficulty, raceLaps: settings.laps } })
      first.controller.dispatch({ type: 'set-race-lighting', lighting: settings.lighting })
      first.controller.dispatch({ type: 'set-race-weather', weather: settings.weather })
      first.controller.dispatch({ type: 'start-race' })
      expect(first.runtime.raceSession.snapshot().setup).toMatchObject(settings)
      first.controller.dispatch({ type: 'pause-race' })
      first.controller.dispatch({ type: 'abandon-race' })
      expect(first.runtime.raceSession.snapshot().result?.outcome).toBe('abandoned')
    } finally { first.controller.destroy() }

    const { controller, runtime } = startController()
    const root = document.createElement('div')
    const host = new DomUiHost(root, controller, runtime)
    onTestFinished(() => { host.destroy(); controller.destroy() })
    host.mount()
    const button = (action: string) => requireFixture(root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`))
    const again = button('race-again')
    expect(again.getAttribute('aria-label')).toContain('Harbor Grid')
    again.click()
    expect(root.querySelector('button[data-car="red"]')?.getAttribute('aria-pressed')).toBe('true')
    expect(button('weather-toggle').dataset.weather).toBe('thunderstorm')
    button('setup-start').click()
    const restarted = requireFixture(runtime.raceSession.snapshot().setup)
    expect(restarted).toMatchObject(settings)
    expect([...requireFixture(restarted.gridPositions)].sort()).toEqual([0, 1, 2, 3])
  })

  it('reuses setup preparation across car changes and cancels it when rendering inputs change', () => {
    const cancelDay = vi.fn()
    const cancelNight = vi.fn()
    const cancelRain = vi.fn()
    const cancelNextTrack = vi.fn()
    const prepareRace = vi.fn<NonNullable<UiRuntime['prepareRace']>>()
      .mockReturnValueOnce(cancelDay)
      .mockReturnValueOnce(cancelNight)
      .mockReturnValueOnce(cancelRain)
      .mockReturnValueOnce(cancelNextTrack)
    const { root, update, host, geometry } = setup('home', { prepareRace })
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const raceSetup: AppSnapshot = { ...snapshot('home'), overlay: { type: 'race-setup' } }

    update(raceSetup)
    const modal = requireFixture(root.querySelector('.race-setup-modal'))
    const map = requireFixture(modal.querySelector('.race-flyover-panel'))
    const route = requireFixture(map.querySelector('.setup-context-route'))
    const lighting = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="lighting-toggle"]'))
    const weather = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="weather-toggle"]'))
    expect(prepareRace).toHaveBeenLastCalledWith(track, geometry.mock.results[0]?.value, 'day', 'none')
    update({ ...raceSetup, preferences: { ...preferences, car: 'red' } })
    expect(prepareRace).toHaveBeenCalledOnce()
    expect(cancelDay).not.toHaveBeenCalled()

    lighting.focus()
    update({ ...raceSetup, raceLighting: 'night' })
    expect(document.activeElement).toBe(lighting)
    expect(cancelDay).toHaveBeenCalledOnce()
    expect(prepareRace).toHaveBeenLastCalledWith(track, geometry.mock.results[0]?.value, 'night', 'none')

    const rainSetup = { ...raceSetup, raceLighting: 'night', raceWeather: 'thunderstorm' } as const
    weather.focus()
    update(rainSetup)
    expect(root.querySelector('.race-setup-modal')).toBe(modal)
    expect(modal.querySelector('.race-flyover-panel')).toBe(map)
    expect(map.querySelector('.setup-context-route')).toBe(route)
    expect(modal.querySelector('[data-action="lighting-toggle"]')).toBe(lighting)
    expect(modal.querySelector('[data-action="weather-toggle"]')).toBe(weather)
    expect(document.activeElement).toBe(weather)
    expect(cancelNight).toHaveBeenCalledOnce()
    expect(prepareRace).toHaveBeenLastCalledWith(track, geometry.mock.results[0]?.value, 'night', 'wet')

    const nextTrack = createStarterTrack(asTrackId('next'), 2)
    update({ ...rainSetup, currentTrack: nextTrack })
    expect(cancelRain).toHaveBeenCalledOnce()
    expect(prepareRace).toHaveBeenCalledTimes(4)

    update({ ...raceSetup, overlay: { type: 'options', returnTo: 'race-setup' } })
    expect(cancelNextTrack).toHaveBeenCalledOnce()
  })

  it('reveals verified Drift stars once without moving focus or replacing Retry on a Career refresh', () => {
    const { root, update, host } = setup('home')
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const result = { finished: true, score: 1130, bestSlide: 190, elapsed: 10, scoringSeconds: 5 }
    const initial: DriftOverlay = { type: 'drift', solo: true, car: 'blue', layout: sprint,
      result: { ...result, verification: { kind: 'pending', raceId: 'verified' } } }
    const state: AppSnapshot = { ...snapshot('home'), driftAvailable: true, overlay: initial }
    update(state)
    const retry = requireFixture(root.querySelector<HTMLButtonElement>('[data-action="drift-retry"]'))
    retry.focus()
    expect(root.querySelector('.mastery-result')).toBeNull()
    const receipt = { car: 'blue', raceId: 'verified', course: 'course', score: 1130, stars: 3, newStars: 3, xp: 750,
      mastery: { stars: 3, bestScore: 1130, soloBests: { blue: 1130 }, clean: true, skill: true } } as const
    const overlay: DriftOverlay = { ...initial, result: { ...result, verification: { kind: 'confirmed', receipt } } }
    update({ ...state, overlay })
    const panel = requireFixture(root.querySelector('.mastery-result'))
    expect(panel.querySelectorAll('[data-new="true"]')).toHaveLength(3)
    expect(panel.textContent).toContain('+750 XP')
    expect(panel.textContent).toContain('Beat 1,130 pts with the sport coupe')
    update({ ...state, overlay: { ...overlay } })
    expect(root.querySelector('.mastery-result')).toBe(panel)
    expect(root.querySelectorAll('.mastery-result')).toHaveLength(1)
    expect(document.activeElement).toBe(retry)
  })

  it('refreshes Drift conditions on the mounted setup without rebuilding the UI', () => {
    const { root, port, update, host } = setup('home')
    document.body.append(root)
    onTestFinished(() => { host.destroy(); root.remove() })
    const overlay: DriftOverlay = { type: 'drift', solo: true, car: 'blue', layout: sprint, lighting: 'day', weather: 'clear' }
    const initial: AppSnapshot = { ...snapshot('home'), driftAvailable: true, overlay, notice: 'Course saved' }
    update(initial)
    const modal = requireFixture(root.querySelector('.drift-solo'))
    const canvas = requireFixture(modal.querySelector('canvas'))
    const action = (name: string) => requireFixture(modal.querySelector<HTMLButtonElement>(`[data-action="${name}"]`))
    const red = action('car-red')
    const tune = action('drift-tune')
    const start = action('drift-start')
    const lighting = action('lighting-toggle')
    const weather = action('weather-toggle')
    red.click()
    weather.focus()
    update({ ...initial, notice: null, overlay: { ...overlay, lighting: 'night', weather: 'thunderstorm' } })
    expect(root.querySelector('.drift-solo')).toBe(modal)
    expect(modal.querySelector('canvas')).toBe(canvas)
    expect(action('car-red')).toBe(red)
    expect(action('drift-tune')).toBe(tune)
    expect(action('drift-start')).toBe(start)
    expect(action('lighting-toggle')).toBe(lighting)
    expect(action('weather-toggle')).toBe(weather)
    expect(document.activeElement).toBe(weather)
    expect(red.getAttribute('aria-pressed')).toBe('true')
    expect(lighting.dataset.lightingMode).toBe('night')
    expect(weather.dataset.weather).toBe('thunderstorm')
    weather.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-weather', weather: 'snowstorm', car: 'red' })
    lighting.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'set-drift-lighting', lighting: 'day', car: 'red' })
    tune.click()
    expect(port.dispatch).toHaveBeenLastCalledWith({ type: 'tune-drift', car: 'red' })
    update({ ...initial, overlay: { ...overlay, result: { finished: true, score: 100, bestSlide: 50, elapsed: 12, scoringSeconds: 2 } } })
    expect(root.querySelector('.drift-solo')).not.toBe(modal)
    expect(root.querySelector('.drift-points')?.textContent).toBe('100 pts')
  })

  it('shows contextual at-grade and branch controls for a selected junction', () => {
    const { root, port, update } = setup('editor')
    const crossingTrack = {
      ...track,
      points: [
        { x: -120, y: -100, surface: 'street' as const },
        { x: 120, y: 100, surface: 'street' as const },
        { x: -120, y: 100, surface: 'street' as const },
        { x: 120, y: -100, surface: 'street' as const },
        { x: -120, y: -100, surface: 'street' as const },
      ],
    }
    update({
      ...snapshot('editor'),
      currentTrack: crossingTrack,
      tracks: [crossingTrack],
      editor: createEditorState(
        crossingTrack.points,
        crossingTrack.trees,
      ),
      editorUi: {
        ...snapshot('editor').editorUi,
        selectedCrossing: '0:2',
      },
    })

    const panel = root.querySelector('[data-crossing-control="0:2"]')
    expect(panel).not.toBeNull()
    expect(panel?.querySelectorAll('button')).toHaveLength(3)
    panel
      ?.querySelector<HTMLButtonElement>('[data-crossing-layer="second"]')
      ?.click()

    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'editor',
      command: {
        type: 'set-crossing-sections',
        firstSegment: 0,
        secondSegment: 2,
        upperSegment: 2,
      },
    })
  })

  it('selects decoration groups, cone sides and the dedicated eraser', () => {
    const { root, port, update, host } = setup('editor')
    const base = snapshot('editor')
    const editor = { ...base.editor, environmentId: 'grass' as const, sceneryZones: [
      { x: 0, y: 0, kind: 'forest' as const, density: 80, seed: 0 },
    ] }
    update({ ...base, editor, editorUi: { ...base.editorUi, tool: 'decorate' } })
    expect(root.querySelector('[data-decoration="crosswalk"]')?.getAttribute('aria-pressed')).toBe('true')
    root.querySelector<HTMLButtonElement>('[data-action="decorations-edges"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-decoration', decoration: 'cones' })
    update({ ...base, editor, editorUi: { ...base.editorUi, tool: 'decorate', decoration: 'cones' } })
    root.querySelector<HTMLButtonElement>('[data-decoration="cones-left"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-decoration', decoration: 'cones-left' })
    root.querySelector<HTMLButtonElement>('[data-action="decoration-erase"]')?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-decoration', decoration: 'erase' })
    host.destroy()
  })

  it('shows SURFACE, OVERPASS and JUMP brushes for the structure tool', () => {
    const { root, port, update } = setup('editor')
    update({
      ...snapshot('editor'),
      editorUi: {
        ...snapshot('editor').editorUi,
        tool: 'structure',
      },
    })

    const overpass = root.querySelector<HTMLButtonElement>(
      '[data-structure-brush="overpass"]',
    )
    expect(overpass).not.toBeNull()
    expect(
      root.querySelector('[data-structure-brush="surface"]'),
    ).not.toBeNull()
    expect(
      root.querySelector('[data-structure-brush="surface"]')?.textContent,
    ).toBe('SURFACE')
    const jump = root.querySelector<HTMLButtonElement>('[data-structure-brush="jump"]')
    expect(jump?.textContent).toBe('JUMP')
    jump?.click()
    expect(port.dispatch).toHaveBeenCalledWith({ type: 'set-editor-structure', structure: 'jump' })
    expect(overpass?.textContent).toBe('OVERPASS')
    overpass?.click()
    expect(port.dispatch).toHaveBeenCalledWith({
      type: 'set-editor-structure',
      structure: 'overpass',
    })
  })
})

it('isolates pending reward history across a Garage account switch', async () => {
  let account: CloudAccount = { userId: 'account-a', progress: { ledger: newQuestLedger(0), ownedOutfits: [], equippedOutfits: {}, revision: 1, legacyImported: false } }
  let epoch = 1
  let resolveOldPaint!: (page: PaintHistoryPage) => void
  let resolveOldXp!: (history: ProgressionHistory) => void
  const paintHistory = vi.fn((_before?: number, _signal?: AbortSignal): Promise<PaintHistoryPage> =>
    account.userId === 'account-a' ? new Promise(resolve => { resolveOldPaint = resolve }) : Promise.resolve({ items: [] }))
  const progressionHistory = vi.fn((_signal?: AbortSignal): Promise<ProgressionHistory> =>
    account.userId === 'account-a' ? new Promise(resolve => { resolveOldXp = resolve }) : Promise.resolve({ races: [], cups: [] }))
  const cloudProgress: CloudProgressPort = {
    snapshot: () => account, accountEpoch: () => epoch, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
    equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(), paintHistory, progressionHistory,
  }
  const { root, update, host } = setup('home', { cloudProgress })
  const garage = (outfit: string): AppSnapshot => ({ ...snapshot('home'), overlay: { type: 'garage', returnTo: 'home' },
    quests: { ledger: newQuestLedger(0), source: 'cloud', error: null, ownedOutfits: [outfit] } })
  const openHistory = () => {
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="garage-paint-tab"]')).click()
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="garage-appearance-history"]')).click()
  }
  try {
    update(garage('blue:account-a'))
    openHistory()
    expect(root.querySelector('[data-reward-id="outfit:blue:account-a"]')).not.toBeNull()
    const first = root.querySelector('.garage-modal')
    account = { ...account, userId: 'account-b' }
    epoch++
    update(garage('red:account-b'))
    expect(root.querySelector('.garage-modal')).not.toBe(first)
    expect(paintHistory.mock.calls[0]?.[1]?.aborted).toBe(true)
    expect(progressionHistory.mock.calls[0]?.[0]?.aborted).toBe(true)
    openHistory()
    resolveOldPaint({ items: [{ id: 'paint:account-a', sequence: 1, timestamp: 500, kind: 'paint-transaction', schemaVersion: 1,
      economyVersion: 1, type: 'inbox-gift', sourceId: 'gift:a', delta: { silver: 7 } }] })
    resolveOldXp({ races: [{ raceId: '00000000-0000-0000-0000-000000000001', xp: 777, newStars: 1 }], cups: [] })
    await vi.waitFor(() => expect(root.querySelector('[data-reward-id="outfit:red:account-b"]')).not.toBeNull())
    expect(root.querySelector('[data-reward-id="outfit:blue:account-a"]')).toBeNull()
    expect(root.querySelector('[data-transaction-id="paint:account-a"]')).toBeNull()
    expect(root.textContent).not.toContain('+777 XP')
  } finally { host.destroy() }
})

it('preserves the inbox during same-account refresh and disposes it when its context changes', () => {
  let account: CloudAccount = { userId: 'account-a', inboxAllowed: true, progress: null }
  let epoch = 1
  let state: AppSnapshot = { ...snapshot('home'), overlay: { type: 'inbox' } }
  const updates = createAppUpdates()
  const inbox = vi.fn(async (_before?: string, _signal?: AbortSignal) => ({ items: [], unread: 0 }))
  const cloudProgress: CloudProgressPort = {
    snapshot: () => account, accountEpoch: () => epoch, signIn: vi.fn(), refresh: vi.fn(), initialize: vi.fn(),
    equipOutfit: vi.fn(), claim: vi.fn(), paint: vi.fn(), signOut: vi.fn(), inbox, markInboxRead: vi.fn(),
  }
  const root = document.createElement('div')
  const port = createUiControllerStub(() => state, updates.subscribe)
  const host = new DomUiHost(root, port, { ...createUiRuntime(), cloudProgress })
  const update = (next: AppSnapshot) => { state = next; updates.update(state) }
  host.mount()
  try {
    const first = requireFixture(root.querySelector('.inbox-modal'))
    const signal = inbox.mock.calls[0]?.[1]
    update({ ...state, notice: 'Inventory updated' })
    expect(root.querySelector('.inbox-modal')).toBe(first)
    expect(signal?.aborted).toBe(false)
    account = { ...account, userId: 'account-b' }
    epoch++
    update({ ...state })
    const second = requireFixture(root.querySelector('.inbox-modal'))
    expect(second).not.toBe(first)
    expect(signal?.aborted).toBe(true)
    account = { ...account, inboxAllowed: false }
    update({ ...state })
    const third = requireFixture(root.querySelector('.inbox-modal'))
    expect(third).not.toBe(second)
    update({ ...state, preferences: { ...state.preferences, graphicsQuality: 'low' } })
    expect(root.querySelector('.inbox-modal')).not.toBe(third)
    update({ ...state, overlay: { type: 'none' } })
    expect(root.querySelector('.inbox-modal')).toBeNull()
  } finally { host.destroy() }
})

it('opens the secure prompt from guest social navigation without dispatching the restricted action', () => {
  const account = { userId: `guest_${'a'.repeat(32)}`, accountKind: 'guest' }
  const cloudProgress = { snapshot: () => account, subscribe: () => () => undefined } as unknown as CloudProgressPort
  const link = vi.fn(async () => undefined)
  const { root, port, host, update } = setup('home', { cloudProgress, secureAccount: link })
  try {
    const control = root.querySelector<HTMLButtonElement>('[data-action="friends"]')
    expect(control).not.toBeNull()
    control?.click()
    expect(root.querySelector('.secure-account-modal')).not.toBeNull()
    update(snapshot('home'))
    expect(root.querySelector('.secure-account-modal')).not.toBeNull()
    expect(port.dispatch).not.toHaveBeenCalledWith({ type: 'open-friends' })
    root.querySelector<HTMLButtonElement>('[data-action="secure-account-dismiss"]')?.click()
    expect(root.querySelector('.secure-account-modal')).toBeNull()
    expect(link).not.toHaveBeenCalled()
  } finally { host.destroy() }
})

it('starts a guest through the cloud client from the welcome screen', async () => {
  const account = { userId: `guest_${'a'.repeat(32)}`, accountKind: 'guest' as const, progress: null }
  const startGuest = vi.fn(async () => account)
  const initialize = vi.fn(async () => account)
  const cloudProgress = { startGuest, initialize, snapshot: () => undefined } as unknown as CloudProgressPort
  const state: AppSnapshot = { ...snapshot('home'), overlay: { type: 'account-welcome' } }
  const root = document.createElement('div')
  document.body.append(root)
  const port = createUiControllerStub(() => state)
  const host = new DomUiHost(root, port, { ...createUiRuntime(), cloudProgress })
  host.mount()
  try {
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="welcome-start-guest"]')).click()
    await vi.waitFor(() => expect(initialize).toHaveBeenCalledOnce())
    expect(startGuest).toHaveBeenCalledOnce()
  } finally { host.destroy(); root.remove() }
})

it('links a guest through the cloud client from a restricted action', async () => {
  const account = { userId: `guest_${'a'.repeat(32)}`, accountKind: 'guest' }
  const linkGuest = vi.fn(async () => account)
  const cloudProgress = { snapshot: () => account, linkGuest } as unknown as CloudProgressPort
  const { root, host } = setup('home', { cloudProgress })
  document.body.append(root)
  try {
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="friends"]')).click()
    requireFixture(root.querySelector<HTMLButtonElement>('[data-action="secure-account-link"]')).click()
    await vi.waitFor(() => expect(linkGuest).toHaveBeenCalledOnce())
    await vi.waitFor(() => expect(root.querySelector('.secure-account-modal')).toBeNull())
  } finally { host.destroy(); root.remove() }
})
