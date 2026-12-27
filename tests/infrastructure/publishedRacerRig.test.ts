import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { loadPublishedRacerRig } from '@/infrastructure/publishedRacerRig'
import { rigArtworkSha256 } from '@/presentation/racerMotion/layeredRigAssets'
import { decodeWheelRig, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

vi.mock('@/presentation/racerMotion/layeredRigAssets', () => ({ rigArtworkSha256: vi.fn() }))
vi.mock('@/presentation/racerMotion/layeredRigFormat', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/racerMotion/layeredRigFormat')>(), decodeWheelRig: vi.fn(),
}))

const key = 'src/assets/avatars/s1-blue-legendary.webp'
const sha256 = 'a'.repeat(64)
const revision = 'b'.repeat(64)
const customKey = `upload:racer-card:champion-legendary@${revision}`
const url = 'https://game.example/art.webp'
const signal = () => new AbortController().signal
const fetcher = vi.fn<typeof fetch>()
function pkg(sourceKey: string): LayeredRigPackage {
  return { manifest: { format: 'wheeligans-wheelrig', version: 1, source: {
    key: sourceKey, sha256, width: 100, height: 200, image: 'original.webp',
  }, layers: [] }, files: [] }
}
function archive(sourceKey: string) {
  return new Response(new Uint8Array([1, 2, 3]), { headers: { 'X-Racer-Rig-Source-Key': sourceKey } })
}
beforeEach(() => {
  vi.resetAllMocks()
  vi.stubGlobal('fetch', fetcher)
  vi.mocked(rigArtworkSha256).mockResolvedValue(sha256)
})
afterEach(() => vi.unstubAllGlobals())

it('queries a bundled publication by exact source path and actual image hash', async () => {
  const life = signal()
  fetcher.mockResolvedValue(archive(key))
  vi.mocked(decodeWheelRig).mockResolvedValue(pkg(key))
  const rig = await loadPublishedRacerRig({ kind: 'bundled', key }, url, life)
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining(`?key=${encodeURIComponent(key)}&sourceSha256=${sha256}`), { signal: life })
  expect(rig?.sourceSha256).toBe(sha256)
  expect(rig?.artwork).toEqual({ key, url })
})

it('resolves a published custom racer via its award revision, without guessing the asset id', async () => {
  fetcher.mockResolvedValue(archive(customKey))
  vi.mocked(decodeWheelRig).mockResolvedValue(pkg(customKey))
  const rig = await loadPublishedRacerRig({ kind: 'uploaded', id: 'champion', revision }, url, signal())
  expect(fetcher).toHaveBeenCalledWith(expect.stringContaining(`/racer-rig/champion/${revision}/legendary`), expect.any(Object))
  expect(rig?.artwork).toEqual({ key: customKey, url })
  expect(rigArtworkSha256).not.toHaveBeenCalled()
  // Actual image hash is then checked by playback.
  expect(rig?.sourceSha256).toBeUndefined()
})

it('does not decode missing publications and rejects mismatched source identities', async () => {
  fetcher.mockResolvedValueOnce(new Response(null, { status: 404 }))
  const source = { kind: 'uploaded', id: 'champion', revision } as const
  expect(await loadPublishedRacerRig(source, url, signal())).toBeUndefined()
  expect(decodeWheelRig).not.toHaveBeenCalled()
  fetcher.mockResolvedValueOnce(archive(customKey))
  vi.mocked(decodeWheelRig).mockResolvedValueOnce(pkg(key))
  await expect(loadPublishedRacerRig(source, url, signal())).rejects.toThrow('Unexpected racer rig identity.')
})
