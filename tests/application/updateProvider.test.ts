import { describe, expect, it, vi } from 'vitest'
import { GitHubUpdateProvider, PlayUpdateProvider, isNewerRelease, parseReleaseChanges } from '@/application/updates/updateProvider'

describe('GitHub update checks', () => {
  it('compares run and attempt numerically', () => {
    expect(isNewerRelease('android-build-534-1', 533, 2)).toBe(true)
    expect(isNewerRelease('android-build-533-3', 533, 2)).toBe(true)
    expect(isNewerRelease('android-build-533-1', 533, 2)).toBe(false)
    expect(isNewerRelease('android-build-532-9', 533, 2)).toBe(false)
    expect(isNewerRelease('unexpected', 533, 2)).toBe(false)
  })

  it('returns an update only for a newer release', async () => {
    const request = vi.fn(async () => new Response(JSON.stringify({ tag_name: 'android-build-534-1', assets: [{ name: 'trackforge-debug.apk', browser_download_url: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-534-1/trackforge-debug.apk' }] }), { status: 200 }))
    const provider = new GitHubUpdateProvider(533, 1, request as typeof fetch)
    expect(await provider.check()).toEqual({
      version: 'android-build-534-1',
      url: 'https://github.com/Unschoolers/track-forge/releases/latest',
      apkUrl: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-534-1/trackforge-debug.apk',
    })
    expect(request).toHaveBeenCalledOnce()
  })

  it('checks Windows releases against the EXE asset, never the APK', async () => {
    const exeUrl = 'https://github.com/Unschoolers/track-forge/releases/download/android-build-535-1/TrackForge.exe'
    const request = vi.fn(async () => new Response(JSON.stringify({
      tag_name: 'android-build-535-1',
      assets: [
        { name: 'trackforge-debug.apk', browser_download_url: 'https://example.test/other.apk' },
        { name: 'TrackForge.exe', browser_download_url: exeUrl },
      ],
    }), { status: 200 }))
    const provider = new GitHubUpdateProvider(534, 1, request as typeof fetch, 'windows')
    expect(await provider.check()).toEqual({
      version: 'android-build-535-1',
      url: 'https://github.com/Unschoolers/track-forge/releases/latest',
      exeUrl,
    })
    expect(request).toHaveBeenCalledOnce()
  })

  it('never offers an APK-only release as an update for Windows', async () => {
    const provider = new GitHubUpdateProvider(534, 1, async () =>
      new Response(JSON.stringify({ tag_name: 'android-build-535-1', assets: [
        { name: 'trackforge-debug.apk', browser_download_url: 'https://example.test/trackforge-debug.apk' },
      ] }), { status: 200 }), 'windows')
    await expect(provider.check()).rejects.toThrow('no verified EXE')
  })

  it('rejects missing build identity rather than claiming up-to-date', async () => {
    const provider = new GitHubUpdateProvider(Number.NaN, Number.NaN)
    await expect(provider.check()).rejects.toThrow('Installed build version is unavailable')
  })

  it('calls the global fetch as a method to support Android WebView', async () => {
    const original = globalThis.fetch
    const fetchMock = vi.fn(function (this: typeof globalThis, _input: RequestInfo | URL, _init?: RequestInit) {
      if (this !== globalThis) throw new TypeError('Illegal invocation')
      return Promise.resolve(new Response(JSON.stringify({ tag_name: 'android-build-535-1', assets: [{ name: 'trackforge-debug.apk', browser_download_url: 'https://github.com/Unschoolers/track-forge/releases/download/android-build-535-1/trackforge-debug.apk' }] }), { status: 200 }))
    })
    globalThis.fetch = fetchMock as typeof fetch
    try {
      const provider = new GitHubUpdateProvider(534, 1)
      expect((await provider.check())?.version).toBe('android-build-535-1')
      expect(fetchMock).toHaveBeenCalledOnce()
    } finally {
      globalThis.fetch = original
    }
  })

  it('rejects a release without the expected official APK asset', async () => {
    const provider = new GitHubUpdateProvider(533, 1, async () =>
      new Response(JSON.stringify({ tag_name: 'android-build-534-1', assets: [] }), { status: 200 }))
    await expect(provider.check()).rejects.toThrow('no verified APK')
  })

  it('reports server errors', async () => {
    const provider = new GitHubUpdateProvider(533, 1, async () => new Response('', { status: 503 }))
    await expect(provider.check()).rejects.toThrow('HTTP 503')
  })
  it('extracts only PR titles from generated release notes, not build metadata', () => {
    expect(parseReleaseChanges(`TrackForge build 533
## What's Changed
* Fix checkpoints missed at an angle by @dev in https://github.com/Unschoolers/track-forge/pull/150
* [Improve tire grip](https://github.com/Unschoolers/track-forge/pull/151)
## New Contributors
* @dev made their first contribution
### Build details
Commit: abc123`)).toEqual(['Fix checkpoints missed at an angle', 'Improve tire grip'])
    expect(parseReleaseChanges('TrackForge build 533 (Android version code 1000).')).toEqual([])
  })

  it('collects and sorts all published changes newer than the installed build', async () => {
    const releases = [
      { tag_name: 'android-build-535-1', published_at: '2026-11-21T10:00:00Z', body: "## What's Changed\n* New race camera" },
      { tag_name: 'android-build-533-2', body: 'TrackForge 2.0.533.2 (build details only)' },
      { tag_name: 'android-build-534-1', body: "## What's Changed\n* Better braking\n* Better steering" },
      { tag_name: 'android-build-533-1', body: "## What's Changed\n* Already installed" },
      { tag_name: 'android-build-532-1', body: "## What's Changed\n* Too old" },
      { tag_name: 'v2.0', body: 'Other releases' },
    ]
    const request = vi.fn(async () => new Response(JSON.stringify(releases), { status: 200 }))
    const notes = await new GitHubUpdateProvider(533, 1, request as typeof fetch).changesSince('android-build-535-1')
    expect(notes.complete).toBe(true)
    expect(notes.releases.map((note) => note.version)).toEqual([
      'android-build-535-1', 'android-build-534-1', 'android-build-533-2',
    ])
    expect(notes.releases[1]?.changes).toEqual(['Better braking', 'Better steering'])
    expect(notes.releases[2]?.changes).toEqual([])
    expect(request).toHaveBeenCalledOnce()
  })

  it('rejects bad release-history responses without treating them as an empty changelog', async () => {
    const provider = new GitHubUpdateProvider(533, 1, async () => new Response(JSON.stringify({ error: 'rate limited' }), { status: 200 }))
    await expect(provider.changesSince('android-build-534-1')).rejects.toThrow('Invalid release history response')
  })

})

it('selects only the installed Android channel from a paired release', async () => {
  const base = 'https://github.com/Unschoolers/track-forge/releases/download/android-build-535-1/'
  const assets = ['trackforge-debug.apk', 'trackforge-preview.apk', 'TrackForge.exe'].map(name => ({
    name, browser_download_url: base + name,
  }))
  const request: typeof fetch = async () => new Response(JSON.stringify({ tag_name: 'android-build-535-1', assets }))
  expect((await new GitHubUpdateProvider(534, 1, request, 'android', 'preview').check())?.apkUrl).toBe(base + 'trackforge-preview.apk')
  expect((await new GitHubUpdateProvider(534, 1, request).check())?.apkUrl).toBe(base + 'trackforge-debug.apk')
  expect((await new GitHubUpdateProvider(534, 1, request, 'windows', 'preview').check())?.exeUrl).toBe(base + 'TrackForge.exe')
})
it('never falls back to production if a preview asset is missing or mismatched', async () => {
  const base = 'https://github.com/Unschoolers/track-forge/releases/download/android-build-535-1/'
  const request = (assets: unknown[]): typeof fetch => async () => new Response(JSON.stringify({ tag_name: 'android-build-535-1', assets }))
  const production = { name: 'trackforge-debug.apk', browser_download_url: base + 'trackforge-debug.apk' }
  for (const assets of [[production], [production, { name: 'trackforge-preview.apk', browser_download_url: base + 'trackforge-debug.apk' }]]) {
    await expect(new GitHubUpdateProvider(534, 1, request(assets), 'android', 'preview').check()).rejects.toThrow('no verified preview APK')
  }
})

it('uses the independent published Play minimum, never a GitHub APK', async () => {
  const fetcher = vi.fn(async () => new Response(JSON.stringify({ required: true, minimum: '1235' })))
  const provider = new PlayUpdateProvider('https://example.test/api', 1234, fetcher as typeof fetch)
  expect(await provider.check()).toEqual({
    version: 'play-1235', store: 'play', url: 'https://play.google.com/store/apps/details?id=io.trackforge.app',
  })
  expect(fetcher).toHaveBeenCalledWith('https://example.test/api/trackforge/client-version',
    expect.objectContaining({ headers: { 'X-TrackForge-Client': 'play/1234' } }))
})

it('does not offer an unpublished Play update', async () => {
  const provider = new PlayUpdateProvider('https://example.test/api', 1234,
    async () => new Response(JSON.stringify({ required: false })))
  expect(await provider.check()).toBeNull()
})


it('reports unreleased Play services without offering an invalid update', async () => {
  const provider = new PlayUpdateProvider('https://example.test/api', 1234,
    async () => new Response(JSON.stringify({ required: true, unreleased: true })))
  await expect(provider.check()).rejects.toThrow('Google Play online services are not released yet.')
})
