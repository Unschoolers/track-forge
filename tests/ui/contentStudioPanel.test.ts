// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { bundledStudioSkins } from '@/domain/contentStudio/catalog'
import { createContentStudioPanel } from '@/ui/admin/contentStudio/studioPanel'
vi.mock('@/ui/admin/contentStudio/vehiclePreview', () => ({ createStudioVehiclePreview: () => document.createElement('div') }))
vi.mock('@/ui/admin/contentStudio/collectiblePreview', () => ({ createStudioCollectiblePreview: () => document.createElement('div') }))
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
it('imports bundled identities and publishes only the saved revision after confirmation', async () => {
  const content = bundledStudioSkins()[0]
  if (!content) throw new Error('Missing bundled skin')
  const record = { content, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 }
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'save' ? { record } : body?.action === 'publish' ? { record: { ...record, state: 'published', publishedAt: 2 } } : { items: [] })
  const root = createContentStudioPanel(request)
  await tick()
  expect(root.textContent).toContain('yellow:vintage')
  expect(root.textContent).toContain('green:monster-truck')
  click(root, 'studio-import'); click(root, 'studio-save'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'save', content }, 'content-studio')
  click(root, 'studio-publish')
  expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'publish' }), expect.anything())
  click(root, 'studio-confirm-publish'); await tick()
  expect(request).toHaveBeenCalledWith({ action: 'publish', id: content.id, revision: 'a'.repeat(64) }, 'content-studio')
})
it('reports invalid drafts without saving', async () => {
  const request = vi.fn(async () => ({ items: [] }))
  const root = createContentStudioPanel(request); await tick()
  click(root, 'studio-save'); await tick()
  expect(root.querySelector('[role=status]')?.textContent).toMatch(/Invalid/)
  expect(request).toHaveBeenCalledTimes(1)
})
it('rejects unsupported files and keeps a newer import when a read resolves late', async () => {
  let resolveRead: ((value: unknown) => void) | undefined
  const skins = bundledStudioSkins()
  const first = skins[0], second = skins[1]
  if (!first || !second) throw new Error('Missing bundled skins')
  const request = vi.fn((body?: Record<string, unknown>): Promise<unknown> => body?.action === 'read'
    ? new Promise(resolve => { resolveRead = resolve })
    : Promise.resolve({ items: [{ id: first.id, label: first.label, kind: first.kind, rarity: first.rarity, car: first.car, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 }] }))
  const root = createContentStudioPanel(request); await tick()
  const upload = root.querySelector<HTMLInputElement>('input[type=file]')
  if (!upload) throw new Error('Missing upload')
  Object.defineProperty(upload, 'files', { value: [new File(['bad'], 'bad.svg', { type: 'image/svg+xml' })] })
  upload.dispatchEvent(new Event('change')); await tick()
  expect(root.querySelector('[role=status]')?.textContent).toMatch(/PNG or WebP/)
  click(root, 'studio-read')
  const imports = root.querySelectorAll<HTMLButtonElement>('[data-action=studio-import]')
  imports[1]?.click()
  resolveRead?.({ record: { content: first, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 } }); await tick()
  expect(root.querySelector<HTMLInputElement>('input')?.value).toBe(second.label)
})
it('generates a new ID from normal fields and preserves imported IDs when editing', async () => {
  const root = createContentStudioPanel(async () => ({ items: [] })); await tick()
  const labels = [...root.querySelectorAll('label')]
  const input = (name: string) => labels.find(node => node.textContent?.includes(name))?.querySelector<HTMLInputElement>('input')
  const name = input('Name'), id = input('ID (automatic')
  if (!name || !id) throw new Error('Missing editor fields')
  name.value = 'My First Skin'; name.dispatchEvent(new Event('input'))
  expect(id.value).toBe('blue:my-first-skin')
  click(root, 'studio-import')
  const imported = id.value
  expect(id.disabled).toBe(true)
  name.value = 'Renamed'; name.dispatchEvent(new Event('input'))
  expect(id.value).toBe(imported)
  click(root, 'studio-new')
  expect(id.disabled).toBe(false)
  name.value = 'Another'; name.dispatchEvent(new Event('input'))
  expect(id.value).toBe('yellow:another')
})
it('requires a new save after editing a saved revision', async () => {
  const content = bundledStudioSkins()[0]
  if (!content) throw new Error('Missing bundled skin')
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'save'
    ? { record: { content, revision: 'a'.repeat(64), state: 'draft', updatedAt: 1 } } : { items: [] })
  const root = createContentStudioPanel(request); await tick()
  click(root, 'studio-import'); click(root, 'studio-save'); await tick()
  const name = [...root.querySelectorAll('label')].find(node => node.textContent === 'Name')?.querySelector('input')
  if (!name) throw new Error('Missing name field')
  name.value = 'Changed'; name.dispatchEvent(new Event('input'))
  click(root, 'studio-publish')
  expect(root.querySelector('[role=status]')?.textContent).toContain('Save or select')
  expect(request).not.toHaveBeenCalledWith(expect.objectContaining({ action: 'publish' }), expect.anything())
})
it('follows opaque cursors through empty pages without replacing the draft', async () => {
  const request = vi.fn(async (_body?: Record<string, unknown>, route?: string) => {
    if (route === 'content-studio') return { items: [], nextCursor: 'first/+cursor' }
    if (route === 'content-studio?cursor=first%2F%2Bcursor') return { items: [], nextCursor: 'second' }
    return { items: [] }
  })
  const root = createContentStudioPanel(request); await tick()
  const name = [...root.querySelectorAll('label')].find(node => node.textContent === 'Name')?.querySelector('input')
  if (!name) throw new Error('Missing name field')
  name.value = 'Draft'; name.dispatchEvent(new Event('input'))
  click(root, 'studio-next'); await tick()
  expect(request).toHaveBeenCalledWith(undefined, 'content-studio?cursor=first%2F%2Bcursor')
  expect(name.value).toBe('Draft')
  click(root, 'studio-next'); await tick()
  expect(request).toHaveBeenCalledWith(undefined, 'content-studio?cursor=second')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-next]')?.disabled).toBe(true)
  click(root, 'studio-first'); await tick()
  expect(name.value).toBe('Draft')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-first]')?.disabled).toBe(true)
})
it('retains the preview when a previously applied field change blurs', async () => {
  const root = createContentStudioPanel(async () => ({ items: [] })); await tick()
  click(root, 'studio-import')
  const name = [...root.querySelectorAll('label')].find(node => node.textContent === 'Name')?.querySelector('input')
  if (!name) throw new Error('Missing name field')
  const preview = root.querySelector('.studio-preview')?.firstElementChild
  expect(preview).not.toBeNull()
  name.dispatchEvent(new Event('change'))
  expect(root.querySelector('.studio-preview')?.firstElementChild).toBe(preview)
})
