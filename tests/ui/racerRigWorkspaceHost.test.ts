// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { LayeredRigPackage, LayeredRigLayer } from '@/presentation/racerMotion/layeredRigFormat'
import type { RacerRigCloudClient, RacerRigCloudRecord } from '@/ui/admin/contentStudio/racerRigCloudClient'
import { RacerRigWorkspaceHost } from '@/ui/admin/contentStudio/racerRigWorkspaceHost'

const layeredPreview = vi.hoisted(() => ({ load: vi.fn(), update: vi.fn(), dispose: vi.fn(), isolate: vi.fn(), play: vi.fn(), stop: vi.fn(), tap: vi.fn() }))
const decode = vi.hoisted(() => vi.fn<(bytes: Uint8Array) => Promise<LayeredRigPackage>>())
vi.mock('@/presentation/racerMotion/layeredRigFormat', async importOriginal => ({
  ...await importOriginal<typeof import('@/presentation/racerMotion/layeredRigFormat')>(),
  decodeWheelRig: decode,
}))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigPreview', () => ({ createLayeredRigPreview: () => layeredPreview }))
vi.mock('@/ui/admin/contentStudio/racerRigPreview', () => ({ createRigPreview: () => ({ play: vi.fn(), stop: vi.fn(), tap: vi.fn(), intensity: vi.fn() }) }))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigAssets', async importOriginal => ({
  ...await importOriginal<typeof import('@/ui/admin/contentStudio/racerLayeredRigAssets')>(),
  rigArtworkSha256: vi.fn(async () => 'a'.repeat(64)),
  prepareLayeredRigArtwork: vi.fn(async () => new Map()),
}))

const artwork = { key: 'src/assets/test.png', label: 'Test artwork', url: 'data:image/png;base64,fixture' }
const sourceSha256 = 'a'.repeat(64)
const base: LayeredRigLayer = { id: 'base', image: 'layers/base.png', parent: null, x: 0, y: 0, width: 2, height: 1,
  pivot: { x: 1, y: 0 }, joints: [], mesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] },
  animation: { idleDegrees: 1, tapDegrees: 2 } }
const pkg: LayeredRigPackage = { manifest: { format: 'wheeligans-wheelrig', version: 1,
  source: { key: artwork.key, sha256: sourceSha256, image: 'original.png', width: 2, height: 1 },
  layers: [base, { ...base, id: 'head', image: 'layers/head.png', parent: 'base' }] }, files: [] }
const localBytes = new Uint8Array([1])
const remoteBytes = new Uint8Array([2])
const remote: RacerRigCloudRecord = { key: artwork.key, sourceSha256, revision: 'b'.repeat(64), state: 'draft', updatedAt: 1, bytes: remoteBytes }
const cloud: RacerRigCloudClient = { read: vi.fn(), publish: vi.fn() }
const storage = { load: vi.fn<() => Promise<Uint8Array<ArrayBuffer> | undefined>>(), save: vi.fn(async () => {}), remove: vi.fn(async () => {}), removeMatching: vi.fn(async () => true) }
let host: RacerRigWorkspaceHost
function action(name: string): HTMLButtonElement {
  const button = host.root.querySelector<HTMLButtonElement>(`[data-action="layered-rig-${name}"]`)
  if (!button) throw new Error(`Missing action: ${name}`)
  return button
}
beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(cloud.read).mockResolvedValue(remote)
  storage.load.mockResolvedValue(undefined)
  decode.mockResolvedValue(pkg)
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(async () => {}) })
  host = new RacerRigWorkspaceHost(cloud, storage)
})
afterEach(() => { host.dispose(); vi.restoreAllMocks() })

it('restores the database draft by exact artwork identity on another device', async () => {
  await host.load(artwork, () => true)
  expect(cloud.read).toHaveBeenCalledWith(artwork.key, sourceSha256)
  expect(decode).toHaveBeenCalledWith(remoteBytes)
  expect(host.current).toBe(artwork.key)
  expect(host.dirty()).toBe(false)
  expect(action('save').disabled).toBe(true)
  expect(action('publish').disabled).toBe(false)
  expect(action('remove').hidden).toBe(true)
})

it('restores a published revision without making a new draft', async () => {
  vi.mocked(cloud.read).mockResolvedValueOnce({ ...remote, state: 'published', publishedRevision: remote.revision })
  await host.load(artwork, () => true)
  expect(host.dirty()).toBe(false)
  expect(action('publish').textContent).toBe('Published')
  expect(action('publish').disabled).toBe(true)
  expect(storage.save).not.toHaveBeenCalled()
})

it('opens a device draft as already saved and lets the owner publish directly', async () => {
  storage.load.mockResolvedValueOnce(localBytes)
  await host.load(artwork, () => true)
  expect(decode).toHaveBeenCalledWith(localBytes)
  expect(host.dirty()).toBe(false)
  expect(action('save').disabled).toBe(true)
  expect(action('publish').disabled).toBe(false)
  expect(host.root.textContent).toContain('Draft saved on this device')
  expect(cloud.publish).not.toHaveBeenCalled()
  expect(storage.save).not.toHaveBeenCalled()
})

it('retires a matching legacy copy so another device can update the database revision', async () => {
  vi.mocked(cloud.read).mockResolvedValueOnce({ ...remote, state: 'published', publishedRevision: remote.revision })
  storage.load.mockResolvedValueOnce(remoteBytes.slice())
  await host.load(artwork, () => true)
  expect(host.dirty()).toBe(false)
  expect(action('publish').disabled).toBe(true)
  expect(action('remove').hidden).toBe(true)
  expect(storage.removeMatching).toHaveBeenCalledWith(artwork.key, remoteBytes, expect.any(Function))
  const later = new Uint8Array([3])
  vi.mocked(cloud.read).mockResolvedValueOnce({ ...remote, revision: 'c'.repeat(64), bytes: later })
  await host.load(artwork, () => true)
  expect(decode).toHaveBeenLastCalledWith(later)
  expect(host.dirty()).toBe(false)
})

it('does not remove a newer device copy during synced cleanup', async () => {
  vi.mocked(cloud.read).mockResolvedValueOnce({ ...remote, state: 'published', publishedRevision: remote.revision })
  storage.load.mockResolvedValueOnce(remoteBytes.slice())
  storage.removeMatching.mockResolvedValueOnce(false)
  await host.load(artwork, () => true)
  expect(host.root.textContent).toContain('A different device copy was kept')
  expect(action('remove').hidden).toBe(false)
  expect(host.dirty()).toBe(false)
})

it('still restores a local copy if the database is unavailable', async () => {
  storage.load.mockResolvedValueOnce(localBytes)
  vi.mocked(cloud.read).mockRejectedValueOnce(new Error('Offline'))
  await host.load(artwork, () => true)
  expect(decode).toHaveBeenCalledWith(localBytes)
  expect(host.dirty()).toBe(false)
  expect(host.root.textContent).toContain('Offline')
  expect(host.root.textContent).toContain('Draft saved on this device')
  expect(cloud.publish).not.toHaveBeenCalled()
})

it('restores database rig even if the device copy cannot be read', async () => {
  storage.load.mockRejectedValueOnce(new Error('No local storage'))
  await host.load(artwork, () => true)
  expect(decode).toHaveBeenCalledWith(remoteBytes)
  expect(host.root.textContent).toContain('No local storage')
  expect(host.dirty()).toBe(false)
})

it('falls back to the good database copy without deleting an invalid device draft', async () => {
  storage.load.mockResolvedValueOnce(localBytes)
  decode.mockRejectedValueOnce(new Error('Bad archive'))
  await host.load(artwork, () => true)
  expect(decode).toHaveBeenLastCalledWith(remoteBytes)
  expect(host.root.textContent).toContain('Bad archive')
  expect(storage.remove).not.toHaveBeenCalled()
  expect(host.dirty()).toBe(false)
})

it('discards only the device copy and reloads the existing database rig', async () => {
  storage.load.mockResolvedValueOnce(localBytes)
  await host.load(artwork, () => true)
  vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(true)
  action('remove').click()
  await vi.waitFor(() => expect(cloud.read).toHaveBeenCalledTimes(2))
  expect(storage.removeMatching).toHaveBeenCalledWith(artwork.key, localBytes, expect.any(Function))
  expect(cloud.read).toHaveBeenCalledTimes(2)
  expect(decode).toHaveBeenLastCalledWith(remoteBytes)
  expect(storage.save).not.toHaveBeenCalled()
  expect(cloud.publish).not.toHaveBeenCalled()
})

it('preserves a local draft when a legacy unpublished copy matches it', async () => {
  storage.load.mockResolvedValueOnce(remoteBytes.slice())
  await host.load(artwork, () => true)
  expect(storage.removeMatching).not.toHaveBeenCalled()
  expect(action('publish').disabled).toBe(false)
  expect(action('remove').hidden).toBe(false)
})

it('undoes edits to a single-image fallback and clears history on artwork change', async () => {
  vi.mocked(cloud.read).mockResolvedValue(undefined)
  await host.load(artwork, () => true)
  const read = (name: string) => {
    const target = host.root.querySelector<HTMLButtonElement>(`[data-action="racer-rig-${name}"]`)
    if (!target) throw new Error('Missing history control')
    return target
  }
  const intensity = host.root.querySelector<HTMLInputElement>('[aria-label="Movement intensity"]')
  if (!intensity) throw new Error('Missing intensity slider')
  intensity.value = '20'
  intensity.dispatchEvent(new Event('input', { bubbles: true }))
  expect(host.dirty()).toBe(true)
  read('undo').click()
  expect(host.dirty()).toBe(false)
  expect(intensity.value).toBe('100')
  read('redo').click()
  expect(intensity.value).toBe('20')
  await host.load({ ...artwork, key: 'src/assets/other.png' }, () => true)
  expect(read('undo').disabled).toBe(true)
  expect(read('redo').disabled).toBe(true)
})
