// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createStoredZip } from '@/infrastructure/export/storedZip'
import { saveNewLayeredRigDrafts } from '@/infrastructure/storage/layeredRigDraftStore'
import { createLayeredRigImporter } from '@/ui/admin/contentStudio/racerLayeredRigImporter'
import { prepareLayeredRigArtwork } from '@/ui/admin/contentStudio/racerLayeredRigAssets'
import type { RigArtworkOption } from '@/ui/admin/contentStudio/racerRigSources'

vi.mock('@/infrastructure/storage/layeredRigDraftStore', () => ({ saveNewLayeredRigDrafts: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/racerLayeredRigAssets', () => ({ prepareLayeredRigArtwork: vi.fn() }))
vi.mock('@/presentation/racerMotion/layeredRigFormat', async original => ({
  ...await original<typeof import('@/presentation/racerMotion/layeredRigFormat')>(),
  decodeWheelRig: async (bytes: Uint8Array) => {
    if (!bytes.length) throw new Error('Invalid rig')
    return { manifest: { source: { key: new TextDecoder().decode(bytes) } } }
  },
}))

function option(key: string): RigArtworkOption {
  return { key, group: 'Cup', label: key, detail: key, rarity: 'Legendary', load: async () => ({ key, label: key, url: key }) }
}
const options = [option('yellow'), option('green')]
const bytes = (text: string) => new TextEncoder().encode(text)
const first = { name: 'packages/first.wheelrig', bytes: bytes('yellow') }
const second = { name: 'packages/second.wheelrig', bytes: bytes('green') }
const kit = createStoredZip([first, second, { name: 'README.md', bytes: bytes('instructions') }])

function setup(pendingKey?: string) {
  const single = vi.fn(async () => true)
  const saved = vi.fn()
  const view = createLayeredRigImporter({ single, saved, options: () => options, pendingKey: () => pendingKey })
  const input = view.root.querySelector('input')
  const button = view.root.querySelector('button')
  if (!input || !button) throw new Error('Missing import controls')
  function select(data: Uint8Array) {
    const file = { size: data.length, arrayBuffer: async () => new Uint8Array(data).buffer }
    Object.defineProperty(input, 'files', { value: [file], configurable: true })
    input?.dispatchEvent(new Event('change'))
  }
  const done = () => vi.waitFor(() => expect(button.disabled).toBe(false))
  return { single, saved, view, select, done }
}

afterEach(() => vi.resetAllMocks())

it('checks each embedded package then stores all drafts together and reports existing drafts', async () => {
  const { view, select, done, saved, single } = setup()
  vi.mocked(saveNewLayeredRigDrafts).mockResolvedValueOnce(['green']).mockResolvedValueOnce([])
  select(kit)
  await done()
  expect(prepareLayeredRigArtwork).toHaveBeenCalledTimes(2)
  expect(saveNewLayeredRigDrafts).toHaveBeenCalledOnce()
  const drafts = vi.mocked(saveNewLayeredRigDrafts).mock.calls[0]?.[0]
  expect(Array.from(drafts ?? [], ([key, data]) => [key, [...data]])).toEqual([
    ['yellow', [...first.bytes]], ['green', [...second.bytes]],
  ])
  expect(view.root.textContent).toContain('Saved 1 draft on this device. Kept 1 existing draft.')
  expect(saved).toHaveBeenCalledWith(['green'])
  select(kit)
  await done()
  expect(view.root.textContent).toContain('Kept 2 existing drafts.')
  expect(saved).toHaveBeenCalledTimes(1)
  expect(single).not.toHaveBeenCalled()
})

it.each([
  ['corrupt', '', 'Invalid rig'],
  ['outdated', 'unknown', 'Matching artwork'],
  ['duplicate', 'yellow', 'same artwork'],
])('rejects a %s later package before saving any drafts', async (_, source, reason) => {
  const { view, select, done } = setup()
  select(createStoredZip([first, { ...second, bytes: bytes(source) }]))
  await done()
  expect(view.root.textContent).toContain(second.name)
  expect(view.root.textContent).toContain(reason)
  expect(saveNewLayeredRigDrafts).not.toHaveBeenCalled()
})

it('reports storage failure and never opens a missing draft', async () => {
  const { view, select, done, saved } = setup()
  vi.mocked(saveNewLayeredRigDrafts).mockRejectedValueOnce(new Error('Storage full'))
  select(kit)
  await done()
  expect(view.root.textContent).toContain('Storage full')
  expect(saved).not.toHaveBeenCalled()
})

it('stops without saving or updating the suspended editor', async () => {
  const { view, select } = setup()
  vi.mocked(prepareLayeredRigArtwork).mockImplementationOnce(async () => { view.stop(); return new Map() })
  select(kit)
  await vi.waitFor(() => expect(prepareLayeredRigArtwork).toHaveBeenCalledOnce())
  expect(view.root.querySelector('[role="status"]')?.textContent).toBe('')
  expect(saveNewLayeredRigDrafts).not.toHaveBeenCalled()
})

it('keeps single-package imports editable without automatically saving them', async () => {
  const { select, done, single } = setup()
  select(createStoredZip([{ name: 'rig.json', bytes: bytes('manifest') }]))
  await done()
  expect(single).toHaveBeenCalledOnce()
  expect(saveNewLayeredRigDrafts).not.toHaveBeenCalled()
})


it('protects open, unsaved edits matching an entry in the kit', async () => {
  const { view, select, done, saved } = setup('green')
  select(kit)
  await done()
  expect(view.root.textContent).toContain('Save the open rig')
  expect(saveNewLayeredRigDrafts).not.toHaveBeenCalled()
  expect(saved).not.toHaveBeenCalled()
})
