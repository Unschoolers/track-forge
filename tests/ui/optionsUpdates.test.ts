// @vitest-environment jsdom

import { requireFixture } from '../fixtures/requireFixture'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AppSnapshot } from '@/application/appState'
import { holdUpdateUntilSaved } from '@/application/updates/updatePersistenceGate'
import { CloudProgressClient } from '@/application/progression/cloudProgress'
import { stageSavedReply } from '@/ui/components/savedChallengeReplyActions'
import type { SavedChallengeReplyStore } from '@/application/progression/savedChallengeReplies'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import { createStarterTrack } from '@/domain/track/starterTrack'
import { asTrackId } from '@/domain/model'

const native = vi.hoisted(() => ({
  current: vi.fn(),
  install: vi.fn(),
  download: vi.fn(),
  cancel: vi.fn(),
  openBrowser: vi.fn(),
  release: vi.fn(),
}))

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
  registerPlugin: () => native,
}))

vi.mock('@/infrastructure/updates/androidRelease', () => ({ androidRelease: native.release }))

import { createOptionsModal } from '@/ui/modals/optionsModal'

beforeEach(() => {
  native.release.mockReset().mockReturnValue({
    channel: 'production', versionCode: 1053301, versionName: '2.0.533.1', run: 533, attempt: 1,
  })
})

function showDownloadedUpdate() {
  const overlay = createOptionsModal(
    {
      overlay: { type: 'options', returnTo: 'home' },
      preferences: {
        difficulty: 'normal',
        audioEnabled: true,
        hapticsEnabled: true,
        dynamicZoomEnabled: true,
      },
    } as AppSnapshot,
    {
      close: vi.fn(), editPlayerName: vi.fn(),
      preferences: vi.fn(),
      previewVolume: vi.fn(),
      setVolume: vi.fn(),
    },
  )
  document.body.replaceChildren(overlay)
  overlay.querySelector<HTMLButtonElement>('[data-action="options-tab-updates"]')?.click()
  return overlay
}

function showAvailableUpdate(version: string) {
  const overlay = createOptionsModal({
    overlay: { type: 'options', returnTo: 'home', tab: 'updates' },
    preferences: {
      difficulty: 'normal', audioEnabled: true,
      hapticsEnabled: true, dynamicZoomEnabled: true,
    },
  } as AppSnapshot, {
    close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
    previewVolume: vi.fn(), setVolume: vi.fn(),
  }, { initialTab: 'updates', availableUpdate: {
    version,
    url: 'https://github.com/Unschoolers/track-forge/releases/latest',
    apkUrl: `https://github.com/Unschoolers/track-forge/releases/download/${version}/trackforge-debug.apk`,
  } })
  document.body.replaceChildren(overlay)
  return overlay
}

describe('comfort camera preference', () => {
  beforeEach(() => native.current.mockReset().mockResolvedValue({ state: 'none' }))
  it('offers comfort in Display from a paused race and preserves the dynamic zoom preference', () => {
    const returnTo = 'race' as const
    const preferences = { difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
    const actions = {
      close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
      previewVolume: vi.fn(), setVolume: vi.fn(),
    }
    const render = (comfortCameraEnabled: boolean) => {
      const modal = createOptionsModal({
        overlay: { type: 'options', returnTo },
        preferences: { ...preferences, comfortCameraEnabled },
      } as AppSnapshot, actions)
      document.body.replaceChildren(modal)
      modal.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
      return modal
    }
    const regular = render(false)
    expect(regular.querySelector('[data-action="toggle-zoom"]')).not.toBeNull()
    const toggle = regular.querySelector<HTMLButtonElement>('[data-action="toggle-comfort-camera"]')
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    toggle?.click()
    expect(actions.preferences).toHaveBeenLastCalledWith({ ...preferences, comfortCameraEnabled: true })
    const comfort = render(true)
    expect(comfort.querySelector('[data-action="toggle-zoom"]')).toBeNull()
    const enabled = comfort.querySelector<HTMLButtonElement>('[data-action="toggle-comfort-camera"]')
    expect(enabled?.getAttribute('aria-pressed')).toBe('true')
    enabled?.click()
    expect(actions.preferences).toHaveBeenLastCalledWith({ ...preferences, comfortCameraEnabled: false })
  })
})

describe('show FPS preference', () => {
  it('exposes an off-by-default Display toggle and sends the updated preference', () => {
    const preferences = {
      difficulty: 'normal', audioEnabled: true, hapticsEnabled: true,
      dynamicZoomEnabled: true, showFps: false,
    }
    const actions = {
      close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
      previewVolume: vi.fn(), setVolume: vi.fn(),
    }
    const modal = createOptionsModal({
      overlay: { type: 'options', returnTo: 'home' }, preferences,
    } as AppSnapshot, actions)
    modal.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
    const toggle = modal.querySelector<HTMLButtonElement>('[data-action="toggle-show-fps"]')
    expect(toggle?.getAttribute('aria-pressed')).toBe('false')
    toggle?.click()
    expect(actions.preferences).toHaveBeenCalledWith({ ...preferences, showFps: true })
  })
})

describe('frame rate limit preference', () => {
  it.each([undefined, 30, 60, 120] as const)('offers all three limits and selects %s (120 by default)', frameRateLimit => {
    const preferences = {
      difficulty: 'normal', audioEnabled: true, hapticsEnabled: true,
      dynamicZoomEnabled: true, graphicsQuality: 'medium', showFps: false,
      ...(frameRateLimit === undefined ? {} : { frameRateLimit }),
    }
    const actions = {
      close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
      previewVolume: vi.fn(), setVolume: vi.fn(),
    }
    const modal = createOptionsModal({
      overlay: { type: 'options', returnTo: 'race' }, preferences,
    } as AppSnapshot, actions)
    modal.querySelector<HTMLButtonElement>('[data-action="options-tab-display"]')?.click()
    const group = requireFixture(modal.querySelector('[role="group"][aria-label="Frame rate limit"]'))
    expect(group.querySelectorAll('button')).toHaveLength(3)
    for (const limit of [30, 60, 120]) {
      const choice = requireFixture(group.querySelector<HTMLButtonElement>(`[data-action="frame-rate-limit-${limit}"]`))
      expect(choice.textContent).toBe(`${limit} FPS`)
      expect(choice.getAttribute('aria-pressed')).toBe(String(limit === (frameRateLimit ?? 120)))
      choice.click()
      expect(actions.preferences).toHaveBeenLastCalledWith({ ...preferences, frameRateLimit: limit })
    }
  })
})

describe('Play Store distribution', () => {
  it('never exposes APK updates when the installed binary is from Play, even with production web assets', () => {
    native.release.mockReturnValue({ channel: 'play', versionCode: 1503702, versionName: '2.0.5037.2' })
    native.current.mockReset().mockResolvedValue({ state: 'none' })
    vi.stubEnv('VITE_TRACKFORGE_UPDATE_CHANNEL', 'production')
    try {
      const overlay = showDownloadedUpdate()
      expect(overlay.querySelector('[data-action="options-tab-updates"]')).toBeNull()
      expect(native.current).not.toHaveBeenCalled()
    } finally { vi.unstubAllEnvs() }
  })

  it('never exposes a GitHub APK update or restores an APK download', () => {
    native.current.mockReset().mockResolvedValue({ state: 'none' })
    vi.stubEnv('VITE_TRACKFORGE_UPDATE_CHANNEL', 'play')
    try {
      const overlay = showDownloadedUpdate()
      expect(overlay.querySelector('[data-action="options-tab-updates"]')).toBeNull()
      expect(overlay.querySelector('[data-action="download-update"]')).toBeNull()
      expect(native.current).not.toHaveBeenCalled()
    } finally {
      vi.unstubAllEnvs()
    }
  })
})

describe('home update shortcut', () => {
  it('opens the Updates tab directly with a verified release ready to download', async () => {
    native.current.mockReset().mockResolvedValue({ state: 'none' })
    const overlay = showAvailableUpdate('android-build-999-1')

    const tab = overlay.querySelector('[data-action="options-tab-updates"]')
    expect(tab?.getAttribute('aria-selected')).toBe('true')
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="download-update"]')).not.toBeNull())
    expect(overlay.querySelector('[data-action="download-update"]')?.classList.contains('button-primary')).toBe(true)
    expect(overlay.textContent).toContain('New version available: android-build-999-1')
    expect(overlay.querySelector('[data-options-tab="updates"]')?.getAttribute('hidden')).toBeNull()
  })

  it('preserves the install action when an APK was already downloaded', async () => {
    native.current.mockReset().mockResolvedValue({
      downloadId: 22, version: 'android-build-999-1',
      downloaded: 42, total: 42, state: 'complete',
    })
    const overlay = showAvailableUpdate('android-build-999-1')
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="install-update"]')).not.toBeNull())
    expect(overlay.querySelector('[data-action="download-update"]')).toBeNull()
  })
})


describe('Android download recovery', () => {
  const version = 'android-build-999-1'
  const pending = { downloadId: 22, version, downloaded: 0, total: -1, state: 'pending' }

  it('recovers from a rejected status poll without losing the install action', async () => {
    vi.useFakeTimers()
    try {
      native.current.mockReset()
        .mockResolvedValueOnce(pending)
        .mockRejectedValueOnce(new Error('Native bridge interrupted'))
        .mockResolvedValue({ ...pending, downloaded: 42, total: 42, state: 'complete' })
      const overlay = showAvailableUpdate(version)
      await vi.advanceTimersByTimeAsync(0)
      expect(overlay.textContent).toContain('Native bridge interrupted')
      await vi.advanceTimersByTimeAsync(1000)
      expect(overlay.querySelector('[data-action="install-update"]')).not.toBeNull()
    } finally {
      document.body.replaceChildren()
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it('reports stalled downloads and allows the verified release to open in a browser', async () => {
    vi.useFakeTimers()
    try {
      native.current.mockReset().mockResolvedValue(pending)
      native.openBrowser.mockReset().mockResolvedValue(undefined)
      const overlay = showAvailableUpdate(version)
      await vi.advanceTimersByTimeAsync(30_000)
      expect(overlay.textContent).toContain('No progress for 30 seconds')
      requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="browser-update"]')).click()
      expect(native.openBrowser).toHaveBeenCalledWith({ version })
    } finally {
      document.body.replaceChildren()
      vi.clearAllTimers()
      vi.useRealTimers()
    }
  })

  it('shows the native failure reason and restores the download action after removal', async () => {
    native.current.mockReset().mockResolvedValue({
      ...pending, state: 'failed', reason: 1006, reasonMessage: 'Not enough storage',
    })
    native.cancel.mockReset().mockResolvedValue(undefined)
    const overlay = showAvailableUpdate(version)
    await vi.waitFor(() => expect(overlay.textContent).toContain('Not enough storage (code 1006)'))
    requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="cancel-update"]')).click()
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="download-update"]')).not.toBeNull())
    expect(native.cancel).toHaveBeenCalledOnce()
    expect(overlay.querySelector('[data-action="browser-update"]')).not.toBeNull()
  })
})

describe('release notes shortcut', () => {
  it('opens the aggregated build history from a compact icon and returns without losing the APK action', async () => {
    vi.stubEnv('VITE_TRACKFORGE_BUILD_RUN', '999')
    vi.stubEnv('VITE_TRACKFORGE_BUILD_ATTEMPT', '1')
    native.current.mockReset().mockResolvedValue({ state: 'none' })
    const originalFetch = globalThis.fetch
    globalThis.fetch = vi.fn(async () => new Response(JSON.stringify([
      { tag_name: 'android-build-535-1', body: "## What's Changed\n* Better steering" },
      { tag_name: 'android-build-534-1', body: "## What's Changed\n* More grip" },
      { tag_name: 'android-build-533-1', body: '' },
    ]), { status: 200 })) as typeof fetch
    try {
      const overlay = showAvailableUpdate('android-build-535-1')
      await vi.waitFor(() => expect(overlay.querySelector('[data-action="view-release-notes"]')).not.toBeNull())
      const icon = requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="view-release-notes"]'))
      expect(icon.querySelector('svg path')).not.toBeNull()
      expect(icon.getAttribute('aria-label')).toBe('View release notes')
      icon.click()
      await vi.waitFor(() => expect(overlay.textContent).toContain('Better steering'))
      expect(overlay.querySelector('.release-notes-active')).toBeNull()
      expect(overlay.classList.contains('release-notes-active')).toBe(true)
      expect(overlay.textContent).toContain('More grip')
      overlay.querySelector<HTMLButtonElement>('[data-action="back-release-notes"]')?.click()
      expect(overlay.classList.contains('release-notes-active')).toBe(false)
      expect(overlay.querySelector('[data-action="download-update"]')).not.toBeNull()
    } finally {
      globalThis.fetch = originalFetch
      vi.unstubAllEnvs()
    }
  })
})

describe('native APK installation feedback', () => {
  beforeEach(() => {
    native.current.mockReset().mockResolvedValue({
      downloadId: 22,
      version: 'android-build-550-1',
      downloaded: 42,
      total: 42,
      state: 'complete',
    })
    native.install.mockReset()
  })

  it('does not open the Android installer while a local race result is saving', async () => {
    const releaseSave = holdUpdateUntilSaved()
    native.install.mockResolvedValue({ state: 'installer-opened' })
    try {
      const overlay = showDownloadedUpdate()
      await vi.waitFor(() => expect(overlay.querySelector('[data-action="install-update"]')).not.toBeNull())
      const install = requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="install-update"]'))
      install.click()
      expect(native.install).not.toHaveBeenCalled()
      expect(overlay.textContent).toContain('Saving your race result')
      releaseSave()
      install.click()
      await vi.waitFor(() => expect(native.install).toHaveBeenCalledOnce())
    } finally { releaseSave() }
  })

  it.each([
    { name: 'requires unknown-app permission and allows retry', configure: () => native.install.mockResolvedValue({ state: 'permission-required' }), message: 'Allow installs from Wheeligans in Android Settings', retry: true },
    { name: 'reports installation errors and allows retry', configure: () => native.install.mockRejectedValue(new Error('Downloaded APK is not a newer version.')), message: 'Downloaded APK is not a newer version.', retry: true },
    { name: 'confirms that the Android installer opened', configure: () => native.install.mockResolvedValue({ state: 'installer-opened' }), message: 'Confirm installation in the Android prompt.', retry: false },
  ])('$name', async ({ configure, message, retry }) => {
    configure()
    const overlay = showDownloadedUpdate()
    await vi.waitFor(() => expect(overlay.querySelector('[data-action="install-update"]')).not.toBeNull())
    const install = overlay.querySelector<HTMLButtonElement>('[data-action="install-update"]')
    if (!install) throw new Error('Missing install action')
    install.click()
    await vi.waitFor(() => expect(overlay.textContent).toContain(message))
    expect(native.install).toHaveBeenCalledOnce()
    if (retry) expect(install.disabled).toBe(false)
  })
})


describe('profile customization', () => {
  it('opens separate avatar and topper editors from the remembered profile', () => {
    const editAvatar = vi.fn()
    const editTopper = vi.fn()
    const preferences = vi.fn()
    const modal = createOptionsModal({
      overlay: { type: 'options', returnTo: 'home' },
      preferences: {
        car: 'green', difficulty: 'normal', audioEnabled: true,
        hapticsEnabled: true, dynamicZoomEnabled: true,
        playerIdentity: { icon: 'crown', color: 'gold' },
      },
    } as AppSnapshot, {
      close: vi.fn(), editPlayerName: vi.fn(), editAvatar, editTopper, preferences,
      previewVolume: vi.fn(), setVolume: vi.fn(),
    })
    document.body.replaceChildren(modal)
    requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="options-tab-profile"]')).click()
    const avatar = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="edit-profile-avatar"]'))
    const topper = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="edit-profile-topper"]'))
    expect(avatar.querySelector('.racer-portrait')).not.toBeNull()
    expect(topper.querySelector('.topper-marker')).not.toBeNull()
    expect(topper.textContent).toContain('Champion')
    expect(topper.textContent?.toLowerCase()).toContain('gold')
    expect(modal.querySelector('[data-action="open-collection"]')).toBeNull()
    expect(modal.querySelector('[data-action^="options-topper-icon-"]')).toBeNull()
    avatar.click()
    topper.click()
    expect(editAvatar).toHaveBeenCalledOnce()
    expect(editTopper).toHaveBeenCalledOnce()
    expect(preferences).not.toHaveBeenCalled()
  })
})

describe('options category navigation', () => {
  it('keeps every native tab discoverable with an icon, label and working panel', () => {
    native.current.mockResolvedValue({ state: 'none' })
    const modal = createOptionsModal({
      overlay: { type: 'options', returnTo: 'home' },
      preferences: {
        difficulty: 'normal',
        audioEnabled: true,
        hapticsEnabled: true,
        dynamicZoomEnabled: true,
      },
    } as AppSnapshot, {
      close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(),
      previewVolume: vi.fn(), setVolume: vi.fn(),
    })
    document.body.replaceChildren(modal)

    const tabs = Array.from(modal.querySelectorAll<HTMLButtonElement>('[role="tab"]'))
    expect(tabs.map(tab => tab.textContent)).toEqual([
      'Profile', 'Race', 'Audio', 'Display', 'Controls', 'Updates',
    ])
    expect(modal.querySelector<HTMLElement>('[role="tablist"]')?.style.getPropertyValue('--options-tab-count')).toBe('6')
    for (const tab of tabs) {
      expect(tab.querySelector('svg[aria-hidden="true"] path')).not.toBeNull()
      expect(tab.getAttribute('aria-controls')).toBeTruthy()
    }

    const controls = requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="options-tab-controls"]'))
    controls.click()
    expect(controls.getAttribute('aria-selected')).toBe('true')
    expect(modal.querySelector('[data-options-tab="controls"]')?.hasAttribute('hidden')).toBe(false)
    expect(modal.querySelector('[data-options-tab="race"]')?.hasAttribute('hidden')).toBe(true)

    controls.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true }))
    expect(modal.querySelector('[data-action="options-tab-updates"]')?.getAttribute('aria-selected')).toBe('true')
  })
})

it('places the optional account exclusively in the home Options profile tab', () => {
  native.current.mockReset().mockResolvedValue({ state: 'none' })
  const requestCredential = vi.fn(async () => 'token')
  const transport = vi.fn<typeof fetch>()
  const cloudProgress = new CloudProgressClient('https://game.example/api', {
    requestCredential, clearCredentialState: vi.fn(async () => undefined),
  }, transport, { mode: true })
  const state = {
    overlay: { type: 'options', returnTo: 'home' },
    preferences: { difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  } as AppSnapshot
  const actions = {
    close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn(),
  }
  const overlay = createOptionsModal(state, actions, { initialTab: 'updates', cloudProgress })
  document.body.replaceChildren(overlay)
  expect(overlay.querySelector('[data-action="cloud-google-sign-in"]')).toBeNull()
  requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="options-tab-profile"]')).click()
  expect(overlay.querySelector('[data-options-tab="profile"] [data-action="cloud-google-sign-in"]')).toBeNull()
  requireFixture(overlay.querySelector<HTMLButtonElement>('[data-options-tab="profile"] [data-action="cloud-account-menu"]')).click()
  expect(overlay.querySelector('[data-options-tab="profile"] [data-action="cloud-google-sign-in"]')).not.toBeNull()
  expect(requestCredential).not.toHaveBeenCalled()
  expect(transport).not.toHaveBeenCalled()
  const paused = createOptionsModal({ ...state, overlay: { type: 'options', returnTo: 'race' } }, actions, { cloudProgress })
  requireFixture(paused.querySelector<HTMLButtonElement>('[data-action="options-tab-profile"]')).click()
  expect(paused.querySelector('[data-action="cloud-account-menu"]')).toBeNull()
})

it('offers Play online from the home Profile tab only when a destination is supplied', () => {
  const state = {
    overlay: { type: 'options', returnTo: 'home' },
    preferences: { difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  } as AppSnapshot
  const actions = { close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn() }
  const playOnline = vi.fn()
  const navigation = { initialTab: 'profile' as const, playOnline }
  const home = createOptionsModal(state, actions, navigation)
  expect(playOnline).not.toHaveBeenCalled()
  requireFixture(home.querySelector<HTMLButtonElement>('[data-options-tab="profile"] [data-action="options-play-online"]')).click()
  expect(playOnline).toHaveBeenCalledOnce()
  const paused = createOptionsModal({ ...state, overlay: { type: 'options', returnTo: 'race' } }, actions, navigation)
  expect(paused.querySelector('[data-action="options-play-online"]')).toBeNull()
  expect(createOptionsModal(state, actions, { initialTab: 'profile' }).querySelector('[data-action="options-play-online"]')).toBeNull()
})


it('shows the saved profile name as text with an accessible edit icon', () => {
  const editPlayerName = vi.fn()
  const overlay = createOptionsModal({
    overlay: { type: 'options', returnTo: 'home' },
    preferences: { displayName: 'Racer QC', difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
  } as AppSnapshot, { close: vi.fn(), editPlayerName, preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn() })
  overlay.querySelector<HTMLButtonElement>('[data-action="options-tab-profile"]')?.click()
  expect(overlay.querySelector('.options-display-name')?.textContent).toBe('Racer QC')
  expect(overlay.querySelector('input[name="player-name"]')).toBeNull()
  const edit = requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="edit-player-name"]'))
  expect(edit.getAttribute('aria-label')).toBe('Change player name')
  expect(edit.querySelector('svg')).not.toBeNull()
  edit.click()
  expect(editPlayerName).toHaveBeenCalledOnce()
})

it('keeps debug card previews and manual track backups out of Profile even for a connected account', () => {
  native.current.mockReset().mockResolvedValue({ state: 'none' })
  const cloudProgress = new CloudProgressClient('https://game.example/api', {
    requestCredential: vi.fn(async () => 'token'), clearCredentialState: vi.fn(async () => undefined),
  }, vi.fn<typeof fetch>(), { mode: true })
  vi.spyOn(cloudProgress, 'snapshot').mockReturnValue({
    userId: 'owner', trackBackupsAllowed: true,
  } as NonNullable<ReturnType<CloudProgressClient['snapshot']>>)
  const backup = vi.spyOn(cloudProgress, 'backupTrack')
  const list = vi.spyOn(cloudProgress, 'listTrackBackups')
  const modal = createOptionsModal({
    overlay: { type: 'options', returnTo: 'home' },
    preferences: { difficulty: 'normal', audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true },
    tracks: [],
  } as unknown as AppSnapshot, {
    close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn(),
  }, { cloudProgress })
  requireFixture(modal.querySelector<HTMLButtonElement>('[data-action="options-tab-profile"]')).click()
  expect(modal.querySelector('[data-action="cloud-account-menu"]')).not.toBeNull()
  expect(modal.querySelector('[data-action="edit-player-name"]')).not.toBeNull()
  expect(modal.querySelector('[data-action="racer-reveal-preview"]')).toBeNull()
  expect(modal.querySelector('[data-action^="cloud-track-"]')).toBeNull()
  expect(modal.textContent).not.toContain('Private track backups')
  expect(backup).not.toHaveBeenCalled()
  expect(list).not.toHaveBeenCalled()
})

it('keeps the Options shell stable, restores tab scroll and exposes race settings only outside a race', () => {
  native.current.mockReset().mockResolvedValue({ state: 'none' })
  const preferences = { car: 'blue' as const, difficulty: 'normal' as const,
    audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
  const actions = { close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn() }
  const render = (returnTo: 'home' | 'race') => createOptionsModal({
    overlay: { type: 'options', returnTo }, preferences,
  } as AppSnapshot, actions)
  const root = render('home')
  document.body.replaceChildren(root)
  const body = root.querySelector<HTMLElement>('.modal-body')
  const card = root.querySelector('.modal-card')
  const footer = root.querySelector('.modal-footer')
  if (!body || !card || !footer) throw new Error('Missing Options shell')
  const tab = (name: string) => root.querySelector<HTMLButtonElement>(`[data-action="options-tab-${name}"]`)?.click()
  tab('race')
  root.querySelector<HTMLButtonElement>('[data-action="difficulty-hard"]')?.click()
  expect(actions.preferences).toHaveBeenCalledWith({ ...preferences, difficulty: 'hard' })
  tab('audio')
  body.scrollTop = 123
  tab('display')
  expect(body.scrollTop).toBe(0)
  expect(root.querySelector('#options-panel-display')?.textContent).toContain('Haptics')
  expect(root.querySelector('#options-panel-audio')?.textContent).not.toContain('Haptics')
  body.scrollTop = 48
  tab('audio')
  expect(body.scrollTop).toBe(123)
  tab('display')
  expect(body.scrollTop).toBe(48)
  expect(root.querySelector('.modal-card')).toBe(card)
  expect(root.querySelector('.modal-body')).toBe(body)
  expect(root.querySelector('.modal-footer')).toBe(footer)
  const paused = render('race')
  expect(paused.querySelector('[data-action="options-tab-race"], [data-action="difficulty-hard"], [data-action="laps-increase"], [data-action="lighting-toggle"]')).toBeNull()
  expect(paused.querySelector('input[aria-label="Music"]')).not.toBeNull()
  expect(paused.querySelector('input[aria-label="Sound Effects"]')).not.toBeNull()
  expect(paused.querySelector('[data-action="pedalMode-manual"]')).not.toBeNull()
})

it('shows rematch difficulty and reports an explicit choice matching the global setting', () => {
  const track = createStarterTrack(asTrackId('options-rematch'), 1)
  const preferences = { car: 'blue' as const, difficulty: 'normal' as const,
    audioEnabled: true, hapticsEnabled: true, dynamicZoomEnabled: true }
  const setDifficulty = vi.fn()
  const save = vi.fn()
  const root = createOptionsModal({
    overlay: { type: 'options', returnTo: 'race-setup' }, currentTrack: track, preferences,
    raceAgainSelection: { trackId: track.id, choices: { car: 'red', difficulty: 'hard' } },
  } as AppSnapshot, { close: vi.fn(), editPlayerName: vi.fn(), preferences: save, setDifficulty, previewVolume: vi.fn(), setVolume: vi.fn() })
  expect(root.querySelector('[data-action="difficulty-hard"]')?.getAttribute('aria-pressed')).toBe('true')
  root.querySelector<HTMLButtonElement>('[data-action="difficulty-normal"]')?.click()
  expect(setDifficulty).toHaveBeenCalledWith('normal')
  expect(save).not.toHaveBeenCalled()
})

it('exposes only installation controls when an update is mandatory', async () => {
  native.current.mockReset().mockResolvedValue({ state: 'none' })
  const modal = createOptionsModal({
    overlay: { type: 'none' }, preferences: { difficulty: 'normal' },
  } as AppSnapshot, {
    close: vi.fn(), editPlayerName: vi.fn(), preferences: vi.fn(), previewVolume: vi.fn(), setVolume: vi.fn(),
  }, { requiredUpdate: true, availableUpdate: {
    version: 'android-build-999-1', url: 'https://github.com/Unschoolers/track-forge/releases/latest',
    apkUrl: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-999-1/trackforge-debug.apk',
  } })
  document.body.replaceChildren(modal)
  await vi.waitFor(() => expect(modal.querySelector('[data-action="download-update"]')).not.toBeNull())
  expect(modal.dataset.requiredUpdate).toBe('android-build-999-1')
  expect(modal.querySelector('[data-action="close-dialog"]')).toBeNull()
  expect(modal.querySelector('[data-action="options-done"]')).toBeNull()
  expect(modal.querySelector('[data-action="options-tab-profile"]')).toBeNull()
})


it('requires confirmation before discarding a failed save belonging to another account', async () => {
  native.current.mockReset().mockResolvedValue({ state: 'none' })
  const remove = vi.fn(async () => {})
  const store: SavedChallengeReplyStore = { put: async () => { throw new Error('storage unavailable') },
    list: async () => [], remove }
  const draft = stageSavedReply(store, 'another-account', async () => ({ version: 1, owner: 'another-account',
    messageId: 'message', content: 'private ghost', operationId: 'operation', policyVersion: COMMUNITY_POLICY_VERSION }))
  await expect(draft.save()).rejects.toThrow('storage unavailable')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
  const overlay = showDownloadedUpdate()
  const discard = requireFixture(overlay.querySelector<HTMLButtonElement>('[data-action="discard-pending-result"]'))
  discard.click()
  expect(remove).not.toHaveBeenCalled()
  expect(overlay.textContent).not.toContain('another-account')
  expect(overlay.textContent).not.toContain('private ghost')
  discard.click()
  await vi.waitFor(() => expect(overlay.querySelector('[data-action="discard-pending-result"]')).toBeNull())
  expect(remove).not.toHaveBeenCalled()
  confirm.mockRestore()
})
