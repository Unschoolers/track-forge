// @vitest-environment jsdom
import { adminDialogs } from '@/ui/admin/adminDialog'
import { beforeEach, expect, it, vi } from 'vitest'
import { bundledStudioSkins, type StudioContent, type StudioKind, type StudioRecord } from '@/domain/contentStudio/catalog'
import { bundledStudioCosmetics } from '@/domain/contentStudio/bundledCosmetics'
import { createContentStudioPanel } from '@/ui/admin/contentStudio/studioPanel'

const mocks = vi.hoisted(() => ({ options: undefined as undefined | { onOpen: (record: StudioRecord) => void; onImport: (content: StudioContent) => void; onNew: (kind: StudioKind) => void }, import: vi.fn(), copy: vi.fn(), cosmeticCopy: vi.fn(), topperCopy: vi.fn(), update: vi.fn(), dispose: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/studioLibrary', () => ({
  createStudioLibrary: (options: typeof mocks.options) => { mocks.options = options; return Object.assign(document.createElement('section'), { refresh: vi.fn(async () => {}), suspend: vi.fn(), resume: vi.fn() }) },
  createStudioThumbnail: vi.fn(async () => undefined),
}))
vi.mock('@/ui/admin/contentStudio/artworkImport', () => ({ importStudioArtwork: mocks.import }))
vi.mock('@/ui/admin/contentStudio/vehiclePreview', () => ({ createStudioVehiclePreview: () => Object.assign(document.createElement('div'), { update: mocks.update, dispose: mocks.dispose }), copyBundledVehicleArtwork: mocks.copy }))
vi.mock('@/ui/admin/contentStudio/studioBundledReaction', () => ({ copyBundledReactionArtwork: mocks.cosmeticCopy }))
vi.mock('@/ui/admin/contentStudio/studioBundledTopper', () => ({ copyBundledTopperArtwork: mocks.topperCopy }))
vi.mock('@/ui/admin/contentStudio/collectiblePreview', () => ({ createStudioCollectiblePreview: () => document.createElement('div') }))
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
const image = { type: 'upload' as const, dataUrl: png, width: 2, height: 1 }
const record = (content: StudioContent): StudioRecord => ({ content, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 })
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
const control = (root: HTMLElement, text: string) => [...root.querySelectorAll('label')].find(node => node.textContent?.startsWith(text))?.querySelector<HTMLInputElement>('input')
const status = (root: HTMLElement) => root.querySelector('.studio-editor [role=status]')?.textContent
const uploaded = (): StudioContent => ({ id: 'blue:test', kind: 'vehicle-skin', car: 'blue', label: 'Test', rarity: 'Common', artwork: image })
beforeEach(() => { vi.clearAllMocks(); mocks.options = undefined })

it('opens a bundled skin with inherited lights and saves its unchanged identity', async () => {
  const skin = bundledStudioSkins()[0]; if (!skin) throw new Error('Missing skin')
  const request = vi.fn(async () => ({ record: record(skin) }))
  const root = createContentStudioPanel(request); mocks.options?.onImport(skin)
  expect(control(root, 'Headlight 1 X')?.value).not.toBe('')
  expect(root.querySelector<HTMLInputElement>('input[type=file]')?.disabled).toBe(true)
  click(root, 'studio-save'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', content: skin }, 'content-studio')
  click(root, 'studio-publish')
  expect(root.textContent).toContain('a'.repeat(12))
  expect(root.textContent).not.toContain('a'.repeat(64))
  root.dispose()
})
it('blocks save while importing and preserves old image and error when import fails', async () => {
  let reject!: (reason: Error) => void
  mocks.import.mockReturnValue(new Promise((_resolve, fail) => { reject = fail }))
  const request = vi.fn(async (_body?: Record<string, unknown>) => ({ record: record(uploaded()) }))
  const root = createContentStudioPanel(request); mocks.options?.onOpen(record(uploaded()))
  const upload = root.querySelector<HTMLInputElement>('input[type=file]'); if (!upload) throw new Error('Missing upload')
  Object.defineProperty(upload, 'files', { configurable: true, value: [new File(['bad'], 'bad.png', { type: 'image/png' })] })
  upload.dispatchEvent(new Event('change'))
  expect(mocks.import).toHaveBeenCalledWith(expect.any(File), { normalize: true, vehicle: true })
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.disabled).toBe(true)
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-publish]')?.disabled).toBe(true)
  click(root, 'studio-save'); expect(request.mock.calls.filter(([body]) => body)).toHaveLength(0)
  reject(new Error('Invalid image')); await tick()
  expect(status(root)).toBe('Invalid image')
  click(root, 'studio-keep-artwork'); click(root, 'studio-save'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', content: uploaded() }, 'content-studio')
  root.dispose()
})
it('duplicates bundled artwork under a new identity and guards unsaved edits', async () => {
  mocks.copy.mockResolvedValue(image)
  const root = createContentStudioPanel(vi.fn(async () => ({}))); mocks.options?.onImport(bundledStudioSkins()[0] as StudioContent)
  click(root, 'studio-duplicate'); await tick()
  expect(control(root, 'ID (automatic')?.disabled).toBe(false)
  expect(control(root, 'ID (automatic')?.value).toContain('copy')
  click(root, 'studio-back')
  expect(root.querySelector('[role=alert]')?.textContent).toContain('Discard unsaved changes')
  click(root, 'studio-keep-editing'); expect(root.querySelector<HTMLElement>('.studio-editor')?.hidden).toBe(false)
  click(root, 'studio-back'); click(root, 'studio-discard')
  expect(root.querySelector<HTMLElement>('.studio-editor')?.hidden).toBe(true)
  root.dispose()
})
it('retains the vehicle preview on edits and invalidates publication', () => {
  const root = createContentStudioPanel(vi.fn(async () => ({}))); mocks.options?.onOpen(record(uploaded()))
  const preview = root.querySelector('.studio-preview')?.firstElementChild
  const name = control(root, 'Name'); if (!name) throw new Error('Missing name'); name.value = 'Renamed'; name.dispatchEvent(new Event('input'))
  expect(root.querySelector('.studio-preview')?.firstElementChild).toBe(preview)
  expect(mocks.update).toHaveBeenCalled()
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-publish]')?.disabled).toBe(true)
  root.dispose()
})
it('reports invalid drafts without submitting', async () => {
  const request = vi.fn(async (_body?: Record<string, unknown>) => ({})); const root = createContentStudioPanel(request)
  mocks.options?.onNew('avatar'); const name = control(root, 'Name'); if (!name) throw new Error('Missing name'); name.value = 'Test'; name.dispatchEvent(new Event('input')); click(root, 'studio-save'); await tick()
  expect(status(root)).toMatch(/Choose artwork/); expect(request.mock.calls.filter(([body]) => body)).toHaveLength(0)
  root.dispose()
})

it('publishes only the explicitly confirmed revision', async () => {
  const skin = bundledStudioSkins()[0]; if (!skin) throw new Error('Missing skin')
  const current = record(skin)
  const request = vi.fn(async (_body?: Record<string, unknown>) => ({ record: { ...current, state: 'published', publishedAt: 2 } }))
  const root = createContentStudioPanel(request); mocks.options?.onOpen(current)
  click(root, 'studio-publish')
  expect(request.mock.calls.filter(([body]) => body)).toHaveLength(0)
  click(root, 'studio-confirm-publish'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'publish', id: skin.id, revision: current.revision }, 'content-studio')
  root.dispose()
})

it('deletes only confirmed asset drafts and reports failures', async () => {
  const draft = record(uploaded())
  let deletes = 0
  const request = vi.fn(async (body?: Record<string, unknown>) => { if (!body) return { items: [] }; deletes++; if (deletes === 1) throw new Error('Still in use'); return { deleted: true } })
  const root = createContentStudioPanel(request); mocks.options?.onOpen(draft)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValueOnce(false).mockResolvedValue(true)
  click(root, 'studio-delete'); expect(request.mock.calls.filter(([body]) => body)).toHaveLength(0)
  click(root, 'studio-delete'); await tick(); expect(status(root)).toBe('Still in use')
  expect(root.querySelector<HTMLElement>('.studio-editor')?.hidden).toBe(false)
  click(root, 'studio-delete'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'delete', id: draft.content.id, revision: draft.revision }, 'content-studio')
  expect(root.querySelector<HTMLElement>('.studio-editor')?.hidden).toBe(true)
  mocks.options?.onOpen({ ...draft, state: 'published' }); expect(root.querySelector<HTMLButtonElement>('[data-action=studio-delete]')?.hidden).toBe(true)
  confirm.mockRestore(); root.dispose()
})

it('shows category-specific fields and defaults oversized image normalization on', () => {
  const root = createContentStudioPanel(vi.fn(async () => ({})))
  for (const [kind, title, carVisible, reactionVisible] of [
    ['card-background', 'New card background', false, false],
    ['vehicle-skin', 'New car skin', true, false], ['avatar', 'New racer avatar', false, false],
    ['reaction', 'New reaction', false, true], ['topper', 'New topper', false, false],
  ] as const) {
    mocks.options?.onNew(kind)
    expect(root.querySelector('.studio-editor-title')?.textContent).toBe(title)
    const car = [...root.querySelectorAll('label')].find(node => node.textContent?.startsWith('Base car'))
    expect(car?.hidden).toBe(!carVisible)
    const rarity = [...root.querySelectorAll('label')].find(node => node.textContent?.startsWith('Rarity'))
    expect(rarity?.hidden).toBe(kind === 'card-background')
    expect(root.querySelector<HTMLElement>('.studio-reaction-fields')?.hidden).toBe(!reactionVisible)
    expect(control(root, 'Automatically resize oversized artwork')?.checked).toBe(true)
  }
  root.dispose()
})

it('saves a background independently of the driver and publishes only its confirmed revision', async () => {
  mocks.import.mockResolvedValue(image)
  const draft = record({ id: 'card-background:frosty-hills', kind: 'card-background', label: 'Frosty Hills', rarity: 'Common', car: 'blue', artwork: image })
  const request = vi.fn(async (body?: Record<string, unknown>) => {
    if (!body) return { items: [] }
    return { record: body.action === 'save' ? draft : { ...draft, state: 'published', publishedAt: 2 } }
  })
  const root = createContentStudioPanel(request)
  mocks.options?.onNew('card-background')
  const name = control(root, 'Name'), file = control(root, 'Artwork')
  if (!name || !file) throw new Error('Missing background controls')
  name.value = draft.content.label; name.dispatchEvent(new Event('input'))
  Object.defineProperty(file, 'files', { value: [new File(['png'], 'hills.png', { type: 'image/png' })] })
  file.dispatchEvent(new Event('change')); await tick()
  expect(mocks.import).toHaveBeenCalledWith(expect.any(File), { normalize: true, vehicle: false })
  click(root, 'studio-save'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', content: draft.content }, 'content-studio')
  expect(status(root)).toBe('Draft saved.')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-delete]')?.hidden).toBe(false)
  click(root, 'studio-publish')
  expect(request.mock.calls.filter(([body]) => body)).toHaveLength(1)
  expect(root.querySelector('.studio-confirm:not([hidden]) p')?.textContent).toContain('Cup and Season Pass cards')
  click(root, 'studio-confirm-publish'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'publish', id: draft.content.id, revision: draft.revision }, 'content-studio')
  expect(status(root)).toContain('Published.')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-delete]')?.hidden).toBe(true)
  root.dispose()
})

it('explains Cup reward availability for a new car skin and hides a deleted draft', async () => {
  const draft = record(uploaded())
  const request = vi.fn(async () => ({ record: { ...draft, state: 'published', publishedAt: 2 } }))
  const root = createContentStudioPanel(request); mocks.options?.onOpen(draft)
  click(root, 'studio-publish')
  expect(root.textContent).toContain('selectable in Cup Studio')
  click(root, 'studio-confirm-publish'); await tick()
  expect(status(root)).toContain('Players earn the skin through Cup placement.')
  mocks.options?.onOpen(draft)
  const confirm = vi.spyOn(adminDialogs, 'confirm').mockResolvedValue(false)
  click(root, 'studio-delete')
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Hide this draft revision'), expect.any(String))
  confirm.mockRestore(); root.dispose()
})


it('prevents saving an unchanged published revision as a draft', () => {
  const root = createContentStudioPanel(vi.fn(async () => ({})))
  mocks.options?.onOpen({ ...record(uploaded()), state: 'published' })
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.disabled).toBe(true)
  expect(status(root)).toContain('Published revision')
  const name = control(root, 'Name'); if (!name) throw new Error('Missing name')
  name.value = 'Edited'; name.dispatchEvent(new Event('input'))
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.disabled).toBe(false)
  root.dispose()
})

it('reports a published result accurately when saving an existing revision', async () => {
  const draft = record(uploaded())
  const root = createContentStudioPanel(vi.fn(async () => ({ record: { ...draft, state: 'published', publishedAt: 2 } })))
  mocks.options?.onOpen(draft)
  click(root, 'studio-save'); await tick()
  expect(status(root)).toBe('Published revision.')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.disabled).toBe(true)
  root.dispose()
})


it('opens published game cosmetics read-only and duplicates to a separate editable identity', async () => {
  const request = vi.fn(async () => ({}))
  const root = createContentStudioPanel(request)
  const topper = bundledStudioCosmetics().find(item => item.id === 'game:topper:flame')
  if (!topper) throw new Error('Missing topper')
  mocks.options?.onImport(topper)
  expect(status(root)).toContain('Published game artwork')
  expect(control(root, 'Name')?.disabled).toBe(true)
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.hidden).toBe(true)
  mocks.topperCopy.mockResolvedValue(image)
  click(root, 'studio-duplicate'); await tick()
  expect(mocks.topperCopy).toHaveBeenCalledWith(topper.id, 'cyan')
  expect(control(root, 'ID (automatic')?.value).toBe('topper:inferno-cyan-copy')
  expect(control(root, 'Name')?.disabled).toBe(false)
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-save]')?.hidden).toBe(false)
  expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'save' }), expect.anything())
  root.dispose()
})
