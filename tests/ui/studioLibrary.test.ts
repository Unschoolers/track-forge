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
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain('Published')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-library-next]')?.hidden).toBe(true)
  const search = root.querySelector<HTMLInputElement>('input[type=search]')
  if (!search) throw new Error('Missing search field')
  search.value = '  Vehicle Skin  '; click(root, 'studio-library-search'); await tick()
  expect(request).toHaveBeenLastCalledWith(undefined, 'content-studio?kind=vehicle-skin&search=vehicle+skin')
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
  expect(request).toHaveBeenCalledWith(undefined, 'content-studio?kind=vehicle-skin&cursor=a%2Fb')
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

it('filters each category, retains racer artwork and creates the selected kind', async () => {
  const cardSummary = { ...summary, id: 'racer:card', kind: 'racer-card', label: 'Precision Driver' }
  const avatarSummary = { ...summary, id: 'avatar:precision', kind: 'avatar', label: 'Precision avatar' }
  const reaction = { ...summary, id: 'reaction:test', kind: 'reaction', label: 'Wave' }
  const request = vi.fn().mockResolvedValue({ items: [summary, cardSummary, avatarSummary, reaction] })
  const onNew = vi.fn()
  const root = createStudioLibrary({ request, onOpen: vi.fn(), onNew, onImport: vi.fn() })
  await root.refresh()
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain(skin.label)
  expect(root.querySelector('.studio-library-grid')?.textContent).not.toContain('Wave')
  root.setCategory('reaction'); await root.refresh()
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain('Wave')
  expect(root.querySelector('[data-action=studio-library-new]')?.textContent).toBe('+ New reaction')
  click(root, 'studio-library-new'); expect(onNew).toHaveBeenCalledWith('reaction')
  root.setCategory('legacy'); await root.refresh()
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain('Precision Driver')
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain('Precision avatar')
  expect(root.querySelector<HTMLButtonElement>('[data-action=studio-library-new]')?.hidden).toBe(true)
})

it('navigates categories and keeps racer artwork access under Racers', async () => {
  const { studioSections } = await import('@/ui/admin/contentStudio/racerLibrary')
  const { createRacerClient } = await import('@/ui/admin/contentStudio/racerClient')
  const request = vi.fn(async () => ({ items: [] }))
  const onNew = vi.fn()
  const library = createStudioLibrary({ request, onOpen: vi.fn(), onNew, onImport: vi.fn() })
  const root = studioSections(createRacerClient(request), library, vi.fn())
  await root.refresh()
  const picker = root.querySelector<HTMLSelectElement>('select[aria-label="Content category"]')
  if (!picker) throw new Error('Missing content category picker')
  expect(picker.value).toBe('racers')
  expect(root.querySelector('[data-action=studio-racers]')?.getAttribute('aria-pressed')).toBe('true')
  expect(root.querySelector('[data-action=racer-add-avatar]')?.textContent).toBe('+ New racer')
  expect(library.hidden).toBe(true)
  click(root, 'studio-reaction'); await tick()
  expect(picker.value).toBe('reaction')
  expect(library.hidden).toBe(false)
  expect(library.querySelector('[data-action=studio-library-new]')?.textContent).toBe('+ New reaction')
  click(root, 'studio-library-new'); expect(onNew).toHaveBeenCalledWith('reaction')
  picker.value = 'topper'; picker.dispatchEvent(new Event('change')); await tick()
  expect(root.querySelector('[data-action=studio-topper]')?.getAttribute('aria-pressed')).toBe('true')
  expect(root.querySelector('[data-action=studio-reaction]')?.getAttribute('aria-pressed')).toBe('false')
  expect(library.querySelector('[data-action=studio-library-new]')?.textContent).toBe('+ New topper')
  click(root, 'studio-card-background'); await tick()
  expect(request).toHaveBeenLastCalledWith(undefined, 'content-studio?kind=card-background')
  expect(library.querySelector('h3')?.textContent).toBe('Card backgrounds')
  expect(library.querySelector('[role=status]')?.textContent).toContain('No uploads yet')
  click(root, 'studio-library-new'); expect(onNew).toHaveBeenCalledWith('card-background')
  click(root, 'studio-racers'); await tick(); click(root, 'studio-library-legacy'); await tick()
  expect(picker.value).toBe('legacy')
  expect(library.querySelector('h3')?.textContent).toBe('Racer artwork assets')
  expect(root.querySelector('[data-action=studio-racers]')?.getAttribute('aria-pressed')).toBe('true')
  root.dispose()
})

it('keeps built-in scenes read-only and searches background uploads without showing racer tiers', async () => {
  const thumbnail = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
  const content = { ...skin, id: 'card-background:coast', kind: 'card-background', label: 'Coast', artwork: { type: 'upload', ...thumbnail } }
  const item = { ...summary, id: content.id, label: content.label, kind: content.kind, thumbnail }
  const request = vi.fn(async (body?: Record<string, unknown>) => body ? { record: { ...record, content } } : { items: [item, summary] })
  const { root, onOpen } = setup(request)
  root.setCategory('card-background'); await root.refresh()
  const grid = root.querySelector('.studio-library-grid')
  expect(grid?.textContent).toContain('Winter fireplace')
  expect(grid?.textContent).toContain('Night circuit')
  expect(grid?.querySelectorAll('button')).toHaveLength(1)
  expect(grid?.querySelector('button img')?.getAttribute('src')).toBe(thumbnail.dataUrl)
  expect(grid?.textContent).toContain('Draft')
  expect(grid?.textContent).not.toContain(skin.rarity)
  const search = root.querySelector<HTMLInputElement>('input[type=search]')
  if (!search) throw new Error('Missing search')
  search.value = 'Coast'; click(root, 'studio-library-search'); await tick()
  expect(request).toHaveBeenLastCalledWith(undefined, 'content-studio?kind=card-background&search=coast')
  expect(grid?.textContent).not.toContain('Winter fireplace')
  click(root, 'studio-library-card'); await tick()
  expect(onOpen).toHaveBeenCalledWith({ ...record, content })
})

it('keeps an older published background accessible across pages while editing a new draft', async () => {
  const draft = { ...summary, id: 'card-background:pines', kind: 'card-background', label: 'Pines' }
  const published = { ...draft, revision: 'b'.repeat(64), state: 'published', publishedAt: 1 }
  const request = vi.fn(async (_body?: Record<string, unknown>, route?: string) => route?.includes('cursor=')
    ? { items: [published, draft] } : { items: [draft], nextCursor: 'older' })
  const { root } = setup(request)
  root.setCategory('card-background'); await root.refresh()
  click(root, 'studio-library-next'); await tick()
  const tiles = root.querySelectorAll('[data-action=studio-library-card]')
  expect(tiles).toHaveLength(2)
  expect(tiles[0]?.textContent).toMatch(/Draft.*Revision aaaaaaaa/s)
  expect(tiles[1]?.textContent).toMatch(/Published.*Revision bbbbbbbb/s)
})

it('shows game skins once when a saved revision exists and filters game skins by search', async () => {
  const request = vi.fn(async () => ({ items: [summary] }))
  const { root } = setup(request); await root.refresh()
  const grid = root.querySelector('.studio-library-grid')
  expect(Array.from(grid?.querySelectorAll('strong') ?? []).filter(item => item.textContent === skin.label)).toHaveLength(1)
  const search = root.querySelector<HTMLInputElement>('[aria-label="Search content"]')
  if (!search) throw new Error('Missing search')
  search.value = 'no matching game skin'; click(root, 'studio-library-search'); await tick()
  expect(grid?.textContent).not.toContain('Monster Truck')
})

it('never shows previous category items during a pending or failed category request', async () => {
  let rejectNext: (error: Error) => void = () => {}
  const request = vi.fn((_body?: Record<string, unknown>, route?: string) => route?.includes('kind=reaction')
    ? new Promise<unknown>((_resolve, reject) => { rejectNext = reject })
    : Promise.resolve({ items: [summary] }))
  const { root } = setup(request)
  await root.refresh()
  expect(root.querySelector('.studio-library-grid')?.textContent).toContain(skin.label)
  root.setCategory('reaction')
  const pending = root.refresh()
  expect(root.querySelector('.studio-library-grid')?.childElementCount).toBe(0)
  rejectNext(new Error('Could not load reactions'))
  await pending
  expect(root.querySelector('.studio-library-grid')?.childElementCount).toBe(0)
  expect(root.textContent).toContain('Could not load reactions')
})


it('shows all game reactions, searchable and static, even with no saved items', async () => {
  const { root, onImport } = setup(vi.fn(async () => ({ items: [] })))
  root.setCategory('reaction'); await root.refresh()
  const grid = root.querySelector('.studio-library-grid')
  expect(grid?.querySelectorAll('button')).toHaveLength(18)
  expect(grid?.querySelectorAll('.race-reaction[style*="animation: none"]')).toHaveLength(18)
  expect(grid?.textContent?.match(/Published/g)).toHaveLength(18)
  expect(grid?.textContent).toContain('Happy Santa')
  expect(grid?.textContent).toContain('Cheeky Snowman')
  const search = root.querySelector<HTMLInputElement>('input[type=search]')
  if (!search) throw new Error('Missing search')
  search.value = 'off the rails'; click(root, 'studio-library-search'); await tick()
  expect(grid?.querySelectorAll('button')).toHaveLength(1)
  grid?.querySelector('button')?.click()
  expect(onImport).toHaveBeenCalledWith(expect.objectContaining({ id: 'game:reaction:off-the-rails', frames: 16, columns: 4, fps: 10 }))
})

it('shows one tile per topper, not one per color', async () => {
  const { root, onImport } = setup(vi.fn(async () => ({ items: [] })))
  root.setCategory('topper'); await root.refresh()
  const grid = root.querySelector('.studio-library-grid')
  expect(grid?.querySelectorAll('button')).toHaveLength(11)
  expect(grid?.querySelectorAll('.topper-marker')).toHaveLength(11)
  expect(grid?.textContent?.match(/Published · 6 colors/g)).toHaveLength(11)
  const card = Array.from(grid?.querySelectorAll('button') ?? []).find(button => button.textContent?.includes('Burnout'))
  card?.click()
  expect(onImport).toHaveBeenCalledWith(expect.objectContaining({ id: 'game:topper:winged-tire' }))
})

it('preserves custom reaction records with the same label as a game reaction', async () => {
  const custom = { ...summary, id: 'reaction:smile', kind: 'reaction', label: 'Smile' }
  const request = vi.fn(async (_body?: Record<string, unknown>, route?: string) => route?.includes('cursor=') ? { items: [custom] } : { items: [custom], nextCursor: 'page2' })
  const { root } = setup(request)
  root.setCategory('reaction'); await root.refresh()
  click(root, 'studio-library-next'); await tick()
  const grid = root.querySelector('.studio-library-grid')
  expect(grid?.querySelectorAll('button')).toHaveLength(19)
  expect(Array.from(grid?.querySelectorAll('strong') ?? []).filter(item => item.textContent === 'Smile')).toHaveLength(2)
})

it('refreshes a published custom skin tile using its original artwork and preserves its revision', async () => {
  const thumbnail = { dataUrl: 'data:image/webp;base64,UklGRhgBAABXRUJQVlA4IAwBAABQGACdASoAAsAAPpFIoU0lpCMiICgAsBIJaW7hd2EaHAAAE94JyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIiB5OQ99snIe+2TkPfbKBl4uTkPfbJyHvtk5D34AgHvtk5D32ych77ZOREDych77ZOQ99snIe+2UDLxcnIe+2TkPfbJyHvwBAPfbJyHvtk5D32yciIHk5D32ych77ZOQ99soGXi5OQ99snIe+2TkPfgCAe+2TkPfbJyHvtkxAAD+/68UX//Ys5bAvH//+5wP+5wP+5wP424WMlNoFlRJsBAh5vmKh8xzvmOd8xzvmOd8xzvmOd8xzvmOd8wAAAAA', width: 512, height: 192 }
  const artwork = { type: 'upload', ...thumbnail }
  const content = { ...skin, id: 'yellow:custom', label: 'Custom', artwork }
  const oldThumbnail = { dataUrl: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII=', width: 2, height: 1 }
  const published = { ...record, content, state: 'published', publishedAt: 1, thumbnail: oldThumbnail }
  const item = { ...summary, id: content.id, label: content.label, state: 'published', publishedAt: 1, thumbnail: oldThumbnail }
  const request = vi.fn(async (body?: Record<string, unknown>) => body?.action === 'save'
    ? { record: { ...published, thumbnail } } : body ? { record: published } : { items: [item] })
  class ThumbnailImage {
    naturalWidth = 512
    naturalHeight = 192
    onload = () => {}
    set src(_url: string) { this.onload() }
  }
  vi.stubGlobal('Image', ThumbnailImage)
  const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage: vi.fn() } as unknown as CanvasRenderingContext2D)
  const encode = vi.spyOn(HTMLCanvasElement.prototype, 'toDataURL').mockReturnValue(thumbnail.dataUrl)
  try {
    const { root } = setup(request)
    await root.refresh()
    expect(encode).toHaveBeenCalledWith('image/webp', 0.95)
    expect(request).toHaveBeenCalledWith({ action: 'save', content, thumbnail }, 'content-studio')
    expect(root.querySelector('.studio-library-card img')?.getAttribute('src')).toBe(thumbnail.dataUrl)
  } finally { canvas.mockRestore(); encode.mockRestore(); vi.unstubAllGlobals() }
})
