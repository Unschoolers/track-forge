// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { bundledStudioSkins } from '@/domain/contentStudio/catalog'
import { createStudioLibrary } from '@/ui/admin/contentStudio/studioLibrary'

const skin = bundledStudioSkins()[0]
if (!skin) throw new Error('Missing bundled skin fixture')
const revision = 'a'.repeat(64)
const record = { content: skin, revision, state: 'draft', updatedAt: 1 }
const summary = { id: skin.id, kind: skin.kind, label: skin.label, rarity: skin.rarity, car: skin.car, revision, state: 'draft', updatedAt: 1 }
const tick = () => new Promise(resolve => setTimeout(resolve, 0))
const click = (root: HTMLElement, action: string) => root.querySelector<HTMLButtonElement>(`[data-action="${action}"]`)?.click()
const setup = (request: (body?: Record<string, unknown>, route?: string) => Promise<unknown>) => {
  const onOpen = vi.fn(), onNew = vi.fn(), onImport = vi.fn()
  return { root: createStudioLibrary({ request, onOpen, onNew, onImport }), onOpen, onNew, onImport }
}
it('searches on the server and hides paging for an empty result', async () => {
  const request = vi.fn(async () => ({ items: [] }))
  const { root } = setup(request)
  await root.refresh()
  expect(root.textContent).toContain('No saved items yet')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-library-next]')?.hidden).toBe(true)
  const search = root.querySelector<HTMLInputElement>('input[type=search]')
  if (!search) throw new Error('Missing search field')
  search.value = '  Vehicle Skin  '; click(root, 'studio-library-search'); await tick()
  expect(request).toHaveBeenLastCalledWith(undefined, 'content-studio?search=vehicle+skin')
})
it('appends more results and opens the exact selected revision', async () => {
  const request = vi.fn(async (body?: Record<string, unknown>, route?: string) => {
    if (body) return { record }
    return route?.includes('cursor=') ? { items: [] } : { items: [summary], nextCursor: 'a/b' }
  })
  const { root, onOpen } = setup(request)
  await root.refresh()
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-library-next]')?.hidden).toBe(false)
  click(root, 'studio-library-next'); await tick()
  expect(request).toHaveBeenCalledWith(undefined, 'content-studio?cursor=a%2Fb')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-library-next]')?.hidden).toBe(true)
  const cards = root.querySelectorAll<HTMLButtonElement>('[data-action=studio-library-card]')
  cards[0]?.click(); await tick()
  expect(onOpen).toHaveBeenCalledWith(record)
})
it('rejects mismatched responses and ignores a stale search', async () => {
  let resolve!: (value: unknown) => void
  const request = vi.fn((body?: Record<string, unknown>) => body ? Promise.resolve({ record: { ...record, revision: 'b'.repeat(64) } }) : new Promise<unknown>(done => { resolve = done }))
  const { root, onOpen } = setup(request)
  const first = root.refresh(); root.suspend(); resolve({ items: [summary] }); await first
  expect(root.textContent).not.toContain('Revision aaaaaaaa')
  root.resume(); const second = root.refresh(); resolve({ items: [summary] }); await second
  const cards = root.querySelectorAll<HTMLButtonElement>('[data-action=studio-library-card]')
  cards[0]?.click(); await tick()
  expect(onOpen).not.toHaveBeenCalled()
  expect(root.textContent).toContain('Unexpected content revision')
})

it('groups card artwork in the legacy view and sends new racers to Racers', async () => {
  const cardSummary = { ...summary, id: 'racer:card', kind: 'racer-card', label: 'Precision Driver' }
  const request = vi.fn().mockResolvedValue({ items: [summary, cardSummary] })
  const onRacers = vi.fn()
  const root = createStudioLibrary({ request, onOpen: vi.fn(), onNew: vi.fn(), onImport: vi.fn(), onRacers })
  await root.refresh()
  expect(root.textContent).not.toContain('Precision Driver')
  click(root, 'studio-library-legacy'); await tick()
  expect(root.textContent).toContain('Precision Driver')
  expect(root.textContent).toContain('Legacy card artwork')
  expect(root.textContent).not.toContain(skin.label + 'Vehicle skin')
  click(root, 'studio-library-legacy'); await tick()
  expect(root.textContent).not.toContain('Precision Driver')
  const select = root.querySelector<HTMLSelectElement>('[aria-label="New item kind"]')!
  select.value = 'racers'; click(root, 'studio-library-new'); expect(onRacers).toHaveBeenCalledOnce()
})
