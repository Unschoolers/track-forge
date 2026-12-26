// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RacerLayeredRigWorkspace } from '@/ui/admin/contentStudio/racerLayeredRigWorkspace'
import type { RacerRigCloudClient, RacerRigCloudMetadata } from '@/ui/admin/contentStudio/racerRigCloudClient'
import type { LayeredRigLayer, LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

const preview = vi.hoisted(() => ({ load: vi.fn(), update: vi.fn(), dispose: vi.fn(), isolate: vi.fn(), play: vi.fn(), stop: vi.fn(), tap: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigPreview', () => ({ createLayeredRigPreview: () => preview }))
const png = Uint8Array.from(atob('iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='), char => char.charCodeAt(0))
const base: LayeredRigLayer = { id: 'base', image: 'layers/base.png', parent: null, x: 0, y: 0, width: 2, height: 1,
  pivot: { x: 1, y: 0 }, joints: [{ id: 'HP', x: 1, y: 0 }],
  mesh: { vertices: [[0, 0], [1, 0], [0, 1]], triangles: [[0, 1, 2]] }, animation: { idleDegrees: 1, tapDegrees: 2 } }
const pkg: LayeredRigPackage = { manifest: { format: 'wheeligans-wheelrig', version: 1,
  source: { key: 'src/assets/test.png', sha256: '4f1d8b4e95d197d0af7d756eca95dfd6cf7e0c52628b05004db009d7a591146a', image: 'original.png', width: 2, height: 1 },
  layers: [base, { ...base, id: 'head', image: 'layers/head.png', parent: 'base' }] },
  files: ['original.png', 'layers/base.png', 'layers/head.png'].map(name => ({ name, bytes: png })) }
const metadata: RacerRigCloudMetadata = { key: pkg.manifest.source.key, sourceSha256: pkg.manifest.source.sha256, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 }
const cloud = {
  read: vi.fn<RacerRigCloudClient['read']>(async () => undefined),
  save: vi.fn<RacerRigCloudClient['save']>(async () => metadata),
  publish: vi.fn<RacerRigCloudClient['publish']>(async () => ({ ...metadata, state: 'published', publishedRevision: metadata.revision })),
}
const storage = {
  save: vi.fn(async () => {}),
  load: vi.fn<() => Promise<Uint8Array<ArrayBuffer> | undefined>>(async () => undefined),
  remove: vi.fn(async () => {}),
  removeMatching: vi.fn(async () => true),
}
const remove = vi.fn(async () => {})
let workspace: RacerLayeredRigWorkspace
function control<T extends HTMLElement>(selector: string): T {
  const value = workspace.root.querySelector<T>(selector)
  if (!value) throw new Error(`Missing control: ${selector}`)
  return value
}
function action(id: string) { return control<HTMLButtonElement>(`[data-action="layered-rig-${id}"]`) }
function choose(label: string, value: string) {
  const select = control<HTMLSelectElement>(`select[aria-label="${label}"]`)
  select.value = value
  select.dispatchEvent(new Event('change'))
}
beforeEach(() => {
  vi.clearAllMocks()
  workspace = new RacerLayeredRigWorkspace(cloud, storage, remove)
  document.body.append(workspace.root)
  workspace.load(pkg, new Map(), { fromCloud: false })
})
afterEach(() => { workspace.clear(); workspace.root.remove(); vi.restoreAllMocks() })

it('imports as an unsaved draft, edits a selected layer, and saves the archive to the database', async () => {
  expect(workspace.dirty()).toBe(true)
  choose('Layer', 'head')
  action('solo').click()
  expect(preview.isolate).toHaveBeenLastCalledWith('head')
  action('mode-placement').click()
  const input = control<HTMLInputElement>('input[aria-label="Horizontal (%)"]')
  input.value = '50'
  input.dispatchEvent(new Event('input'))
  expect(preview.update).toHaveBeenLastCalledWith(expect.objectContaining({ layers: [base, expect.objectContaining({ id: 'head', x: 1 })] }))
  action('save').click()
  await vi.waitFor(() => expect(workspace.dirty()).toBe(false))
  expect(cloud.save).toHaveBeenCalledWith(pkg.manifest.source.key, pkg.manifest.source.sha256, expect.any(Uint8Array), null)
  expect(storage.save).not.toHaveBeenCalled()
  expect(action('publish').disabled).toBe(false)
  expect(cloud.publish).not.toHaveBeenCalled()
})
it('zooms independently, switches to mesh mode, and transitions from play back to editing', () => {
  action('mode-mesh').click()
  expect(control<HTMLSelectElement>('select[aria-label="Selected point"]').options).toHaveLength(3)
  action('zoom-in').click()
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
  action('play').click()
  expect(preview.play).toHaveBeenCalled()
  expect(control<HTMLElement>('.racer-rig-overlay').hidden).toBe(true)
  action('tap').click()
  control<HTMLCanvasElement>('canvas').click()
  expect(preview.tap).toHaveBeenCalledTimes(2)
  action('play').click()
  expect(preview.stop).toHaveBeenCalled()
  expect(control<HTMLElement>('.racer-rig-overlay').hidden).toBe(false)
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
})
it('requires confirmation to remove the layered rig', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  action('remove').click()
  expect(remove).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  action('remove').click()
  await vi.waitFor(() => expect(remove).toHaveBeenCalledOnce())
})


it('publishes only after a confirmed database save and preserves later unsaved edits', async () => {
  expect(action('publish').disabled).toBe(true)
  action('save').click()
  await vi.waitFor(() => expect(action('publish').disabled).toBe(false))
  action('publish').click()
  expect(cloud.publish).not.toHaveBeenCalled()
  expect(control('.studio-confirm').textContent).toContain('database only')
  action('cancel-publish').click()
  expect(cloud.publish).not.toHaveBeenCalled()
  action('publish').click()
  action('confirm-publish').click()
  await vi.waitFor(() => expect(action('publish').textContent).toBe('Published'))
  expect(cloud.publish).toHaveBeenCalledWith(metadata.key, metadata.sourceSha256, metadata.revision)
  choose('Layer', 'head')
  action('mode-placement').click()
  const input = control<HTMLInputElement>('input[aria-label="Horizontal (%)"]')
  input.value = '50'
  input.dispatchEvent(new Event('input'))
  expect(action('publish').disabled).toBe(true)
  expect(workspace.dirty()).toBe(true)
})

it('keeps recovery data and disables publication on a failed database save', async () => {
  const backup = new Uint8Array([1, 2, 3])
  workspace.load(pkg, new Map(), { fromCloud: false, remote: metadata, localBackup: backup })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  cloud.save.mockRejectedValueOnce(new Error('Database unavailable'))
  action('save').click()
  await vi.waitFor(() => expect(control('.racer-rig-status').textContent).toBe('Database unavailable'))
  expect(workspace.dirty()).toBe(true)
  expect(action('publish').disabled).toBe(true)
  expect(storage.removeMatching).not.toHaveBeenCalled()
  expect(storage.save).not.toHaveBeenCalled()
})

it('cleans up only the recovered device copy after the database confirms the exact draft', async () => {
  const backup = new Uint8Array([1, 2, 3])
  workspace.load(pkg, new Map(), { fromCloud: false, remote: metadata, localBackup: backup })
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  storage.removeMatching.mockResolvedValueOnce(true)
  action('save').click()
  await vi.waitFor(() => expect(workspace.dirty()).toBe(false))
  expect(cloud.save).toHaveBeenCalledWith(metadata.key, metadata.sourceSha256, expect.any(Uint8Array), metadata.revision)
  expect(storage.removeMatching).toHaveBeenCalledWith(metadata.key, backup)
  expect(action('remove').hidden).toBe(true)
})

it('does not delete a different device copy created since the rig was opened', async () => {
  const backup = new Uint8Array([1, 2, 3])
  workspace.load(pkg, new Map(), { fromCloud: false, localBackup: backup })
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  action('save').click()
  expect(cloud.save).not.toHaveBeenCalled()
  expect(storage.removeMatching).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  storage.removeMatching.mockResolvedValueOnce(false)
  action('save').click()
  await vi.waitFor(() => expect(workspace.dirty()).toBe(false))
  expect(storage.removeMatching).toHaveBeenCalledWith(metadata.key, backup)
  expect(control('.racer-rig-status').textContent).toContain('different device copy was kept')
})
