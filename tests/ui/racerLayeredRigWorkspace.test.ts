// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { RacerLayeredRigWorkspace } from '@/ui/admin/contentStudio/racerLayeredRigWorkspace'
import type { RacerRigCloudClient, RacerRigCloudMetadata } from '@/ui/admin/contentStudio/racerRigCloudClient'
import { decodeWheelRig, type LayeredRigLayer, type LayeredRigPackage } from '@/presentation/racerMotion/layeredRigFormat'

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
  publish: vi.fn<RacerRigCloudClient['publish']>(async () => ({ ...metadata, state: 'published', publishedRevision: metadata.revision })),
}
const storage = {
  save: vi.fn(async (_key: string, _bytes: Uint8Array<ArrayBuffer>) => {}),
  load: vi.fn<() => Promise<Uint8Array<ArrayBuffer> | undefined>>(async () => undefined),
  remove: vi.fn(async () => {}),
  removeMatching: vi.fn(async () => true),
}
const remove = vi.fn(async () => {})
const changed = vi.fn()
let workspace: RacerLayeredRigWorkspace
function control<T extends HTMLElement>(selector: string): T {
  const value = workspace.root.querySelector<T>(selector)
  if (!value) throw new Error(`Missing control: ${selector}`)
  return value
}
function action(id: string) { return control<HTMLButtonElement>(`[data-action="layered-rig-${id}"]`) }
beforeEach(() => {
  vi.clearAllMocks()
  workspace = new RacerLayeredRigWorkspace(cloud, storage, remove, changed)
  document.body.append(workspace.root)
  workspace.load(pkg, new Map(), { origin: 'import' })
})
afterEach(() => { workspace.clear(); workspace.root.remove(); vi.restoreAllMocks() })

function slide(label: string, value: number) {
  const input = control<HTMLInputElement>(`input[aria-label="${label}"]`)
  input.value = String(value)
  input.dispatchEvent(new Event('input', { bubbles: true }))
}
function dragEvent(target: Element, name: string, x = 0, y = 0) {
  const event = new MouseEvent(name, { bubbles: true, clientX: x, clientY: y, button: 0 })
  Object.defineProperty(event, 'pointerId', { value: 9 })
  target.dispatchEvent(event)
}
function layer(id: string) { control<HTMLButtonElement>(`[data-action="layered-rig-layer"][data-layer="${id}"]`).click() }
function confirmPublish() { action('publish').click(); action('confirm-publish').click() }

it('saves only on this device, then publishes the exact package in one confirmed request', async () => {
  expect(workspace.dirty()).toBe(true)
  layer('head')
  action('solo').click()
  expect(preview.isolate).toHaveBeenLastCalledWith('head')
  action('mode-placement').click()
  slide('Horizontal (%)', 50)
  expect(preview.update).toHaveBeenLastCalledWith(expect.objectContaining({ layers: [base, expect.objectContaining({ id: 'head', x: 1 })] }))
  action('save').click()
  await vi.waitFor(() => expect(workspace.dirty()).toBe(false))
  const bytes = storage.save.mock.calls[0]?.[1]
  if (!bytes) throw new Error('No local draft.')
  expect((await decodeWheelRig(bytes)).manifest.layers[1]?.x).toBe(1)
  expect(storage.save).toHaveBeenCalledWith(metadata.key, bytes, null)
  expect(cloud.read).not.toHaveBeenCalled()
  expect(cloud.publish).not.toHaveBeenCalled()
  expect(changed).toHaveBeenCalledTimes(1)
  expect(action('publish').disabled).toBe(false)
  action('publish').click()
  expect(control('.studio-confirm').textContent).toContain('database')
  action('cancel-publish').click()
  expect(cloud.publish).not.toHaveBeenCalled()
  confirmPublish()
  await vi.waitFor(() => expect(action('publish').textContent).toBe('Published'))
  expect(cloud.publish).toHaveBeenCalledExactlyOnceWith(metadata.key, metadata.sourceSha256, bytes, null)
  expect(storage.removeMatching).toHaveBeenCalledWith(metadata.key, bytes)
  expect(changed).toHaveBeenCalledTimes(2)
})

it('keeps the numbered list out of the UI, drags the nearest mesh crossing and undoes a whole gesture', () => {
  const details = control<HTMLDetailsElement>('details')
  expect(details.open).toBe(false)
  expect(details.contains(action('mode-mesh'))).toBe(true)
  expect(action('undo').disabled).toBe(true)
  details.open = true
  action('mode-mesh').click()
  expect(workspace.root.querySelector('option[value^="vertex:"]')).toBeNull()
  const overlay = control<HTMLElement>('.racer-rig-overlay')
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(0, 0, 320, 160))
  dragEvent(overlay, 'pointerdown', 319, 0)
  dragEvent(overlay, 'pointermove', 300, 8)
  dragEvent(overlay, 'pointermove', 280, 10)
  dragEvent(overlay, 'pointerup', 280, 10)
  expect(control('[data-layer-point="vertex:1"]')).toBeTruthy()
  const edited = preview.update.mock.lastCall?.[0]
  action('undo').click()
  expect(preview.update).toHaveBeenLastCalledWith(pkg.manifest)
  expect(action('undo').disabled).toBe(true)
  action('redo').click()
  expect(preview.update).toHaveBeenLastCalledWith(edited)
  action('undo').click()
  action('mode-joints').click()
  expect(control<HTMLSelectElement>('select[aria-label="Joint"]').options[1]?.text).toBe('Hip')
  slide('Horizontal (%)', 25)
  expect(action('redo').disabled).toBe(true)
  workspace.load(pkg, new Map(), { origin: 'import' })
  expect(action('undo').disabled).toBe(true)
})

it('preserves zoom through Animate and allows both tap preview gestures', () => {
  action('zoom-in').click()
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
  action('play').click()
  expect(preview.play).toHaveBeenCalled()
  expect(control<HTMLElement>('.racer-rig-overlay').hidden).toBe(true)
  action('tap').click()
  control<HTMLCanvasElement>('canvas').click()
  expect(preview.tap).toHaveBeenCalledTimes(2)
  action('mode-joints').click()
  expect(preview.stop).toHaveBeenCalled()
  expect(control<HTMLElement>('.racer-rig-overlay').hidden).toBe(false)
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
})

it('tunes either chest anchor directly from Animate and coalesces slider changes during playback', async () => {
  const torso = { ...base, id: 'torso', joints: [{ id: 'LB', x: 0, y: 0 }, { id: 'RB', x: 1, y: 0 }] }
  const featured = { ...pkg, manifest: { ...pkg.manifest, layers: [torso, { ...base, image: 'layers/head.png' }] } }
  workspace.load(featured, new Map(), { origin: 'import' })
  layer('base')
  action('play').click()
  const chest = (joint: string) => control<HTMLButtonElement>(`[data-action="layered-rig-chest"][data-joint="${joint}"]`)
  expect(chest('LB').textContent).toBe('Left chest')
  chest('LB').click()
  const slider = control<HTMLInputElement>('input[aria-label="Idle strength"]')
  const initial = slider.value
  dragEvent(slider, 'pointerdown')
  slide('Idle strength', 31)
  slide('Idle strength', 75)
  dragEvent(slider, 'pointerup')
  action('undo').click()
  expect(slider.value).toBe(initial)
  action('redo').click()
  expect(slider.value).toBe('75')
  chest('RB').click()
  expect(slider.value).toBe(initial)
  slide('Tap strength', 42)
  expect(preview.stop).not.toHaveBeenCalled()
  confirmPublish()
  await vi.waitFor(() => expect(workspace.busy()).toBe(false))
  expect(storage.save).not.toHaveBeenCalled()
  const bytes = cloud.publish.mock.calls[0]?.[2]
  if (!bytes) throw new Error('Missing published rig')
  const { manifest } = await decodeWheelRig(bytes)
  expect(manifest.layers[0]?.joints[0]?.motion?.idle).toBe(75)
  expect(manifest.layers[0]?.joints[1]?.motion?.tap).toBe(42)
  expect(manifest.layers[0]?.animation).toEqual(base.animation)
})

it('confirms discard and leaves a different saved device draft intact when cancelling an import', async () => {
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
  workspace.load(pkg, new Map(), { origin: 'import', localBackup: new Uint8Array([42]) })
  action('save').click()
  expect(storage.save).not.toHaveBeenCalled()
  action('remove').click()
  expect(remove).not.toHaveBeenCalled()
  confirm.mockResolvedValue(true)
  action('remove').click()
  await vi.waitFor(() => expect(remove).toHaveBeenCalledWith(undefined))
  await vi.waitFor(() => expect(changed).toHaveBeenCalledTimes(1))
})

it('retains local draft and later edits on publication conflict and storage failure', async () => {
  const backup = new Uint8Array([1, 2, 3])
  workspace.load(pkg, new Map(), { origin: 'local', remote: metadata, localBackup: backup })
  cloud.publish.mockRejectedValueOnce(new Error('Revision changed'))
  confirmPublish()
  await vi.waitFor(() => expect(control('.racer-rig-status').textContent).toBe('Revision changed'))
  expect(cloud.publish).toHaveBeenCalledWith(metadata.key, metadata.sourceSha256, expect.any(Uint8Array), metadata.revision)
  expect(storage.removeMatching).not.toHaveBeenCalled()
  expect(workspace.dirty()).toBe(false)
  slide('Horizontal (%)', 50)
  storage.save.mockRejectedValueOnce(new Error('Quota exceeded'))
  action('save').click()
  await vi.waitFor(() => expect(control('.racer-rig-status').textContent).toBe('Quota exceeded'))
  expect(workspace.dirty()).toBe(true)
  expect(storage.removeMatching).not.toHaveBeenCalled()
  expect(changed).not.toHaveBeenCalled()
})

it('invalidates confirmation on edit, keeps a newer device copy and tracks changes after publication', async () => {
  const localBackup = new Uint8Array([3])
  workspace.load(pkg, new Map(), { origin: 'local', localBackup })
  storage.removeMatching.mockResolvedValueOnce(false)
  action('publish').click()
  slide('Horizontal (%)', 50)
  expect(control<HTMLElement>('.studio-confirm').hidden).toBe(true)
  confirmPublish()
  slide('Vertical (%)', 100)
  await vi.waitFor(() => expect(workspace.busy()).toBe(false))
  expect(workspace.dirty()).toBe(true)
  expect(control('.racer-rig-status').textContent).toContain('newer local draft')
  expect(action('publish').disabled).toBe(false)
  action('undo').click()
  expect(action('publish').textContent).toBe('Published')
  expect(workspace.dirty()).toBe(false)
})
