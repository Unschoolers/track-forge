import './studioLibrary.css'
import { SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import { bundledStudioSkins, decodeStudioRecord, decodeStudioSummary, STUDIO_KINDS, type StudioContent, type StudioKind, type StudioRecord, type StudioSummary, type StudioThumbnail } from '@/domain/contentStudio/catalog'
import { button, createUiSurface, element } from '@/ui/dom'

const ROUTE = 'content-studio'
const labels: Record<StudioKind, string> = { 'vehicle-skin': 'Vehicle skin', avatar: 'Avatar', 'racer-card': 'Racer card', reaction: 'Reaction', topper: 'Topper' }
const bundledImages: Record<string, string> = { 'yellow:vintage': SEASONAL_VEHICLE_ART['yellow:vintage'].url, 'green:monster-truck': SEASONAL_VEHICLE_ART['green:monster-truck'].url }
type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
export interface StudioLibrary extends HTMLElement { refresh(): Promise<void>; suspend(): void; resume(): void }

export async function createStudioThumbnail(content: StudioContent): Promise<StudioThumbnail | undefined> {
  if (content.artwork.type !== 'upload') return undefined
  const image = new Image()
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Could not decode thumbnail artwork.')); image.src = content.artwork.type === 'upload' ? content.artwork.dataUrl : '' })
  const columns = content.kind === 'reaction' ? content.columns ?? content.frames ?? 1 : 1
  const rows = content.kind === 'reaction' ? Math.ceil((content.frames ?? 1) / columns) : 1
  const width = image.naturalWidth / columns, height = image.naturalHeight / rows
  const scale = Math.min(1, 128 / width, 128 / height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Thumbnail creation is unavailable.')
  context.drawImage(image, 0, 0, width, height, 0, 0, canvas.width, canvas.height)
  const dataUrl = canvas.toDataURL('image/webp', 0.7)
  return dataUrl.length <= 32 * 1024 ? { dataUrl, width: canvas.width, height: canvas.height } : undefined
}
function page(value: unknown): { items: StudioSummary[]; nextCursor?: string } {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('Invalid studio list')
  const cursor = 'nextCursor' in value ? value.nextCursor : undefined
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 8192)) throw new Error('Invalid studio cursor')
  return { items: value.items.map(decodeStudioSummary), ...(cursor === undefined ? {} : { nextCursor: cursor }) }
}
function card(title: string, detail: string, image: string | undefined, action: () => void): HTMLElement {
  const node = button('', 'studio-library-card', action, 'tf-menu-action studio-library-card')
  if (image) { const img = element('img'); img.src = image; img.alt = ''; node.append(img) }
  else node.append(element('span', 'studio-library-placeholder', 'Artwork unavailable'))
  node.append(element('strong', '', title), element('span', '', detail))
  return node
}
export function createStudioLibrary(options: { request: Request; onOpen: (record: StudioRecord) => void; onNew: (kind: StudioKind) => void; onImport: (content: StudioContent) => void; onRacers?: () => void }): StudioLibrary {
  const root = createUiSurface('section', 'studio-library', 'dense')
  const status = element('p', 'admin-status'); status.setAttribute('role', 'status')
  const search = element('input', 'admin-announcement-input'); search.type = 'search'; search.maxLength = 80; search.placeholder = 'Search name, ID or kind'; search.setAttribute('aria-label', 'Search content')
  const kind = element('select', 'admin-announcement-input'); kind.setAttribute('aria-label', 'New item kind')
  for (const name of STUDIO_KINDS.filter(value => value !== 'racer-card')) { const option = element('option', '', labels[name]); option.value = name; kind.append(option) }
  const racerOption = element('option', '', 'Racer'); racerOption.value = 'racers'; kind.append(racerOption)
  const grid = element('div', 'studio-library-grid')
  const imports = element('div', 'studio-library-grid')
  for (const skin of bundledStudioSkins()) imports.append(card(skin.label, 'Bundled vehicle skin', bundledImages[skin.id], () => options.onImport(skin)))
  let active = true, generation = 0, cursor: string | undefined
  let query = '', legacy = false
  const next = button('More results', 'studio-library-next', () => { if (cursor) void load(cursor) }, 'tf-menu-action'); next.hidden = true
  async function open(item: StudioSummary): Promise<void> {
    const token = ++generation; status.textContent = 'Opening content…'
    try { const response = await options.request({ action: 'read', id: item.id, revision: item.revision }, ROUTE)
      if (!response || typeof response !== 'object' || !('record' in response)) throw new Error('Invalid studio response')
      const record = decodeStudioRecord(response.record)
      if (record.content.id !== item.id || record.revision !== item.revision) throw new Error('Unexpected content revision.')
      if (active && token === generation) { status.textContent = ''; options.onOpen(record) }
    } catch (error) { if (active && token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open content.' }
  }
  async function load(after?: string): Promise<void> {
    const token = ++generation; status.textContent = 'Loading content…'; next.hidden = true
    const params = new URLSearchParams(); if (query) params.set('search', query); if (after) params.set('cursor', after)
    try {
      const result = page(await options.request(undefined, params.size ? `${ROUTE}?${params}` : ROUTE))
      if (!active || token !== generation) return
      if (!after) grid.replaceChildren()
      for (const item of result.items.filter(item => legacy ? item.kind === 'racer-card' : item.kind !== 'racer-card')) grid.append(card(item.label, `${labels[item.kind]} · ${item.rarity}\n${item.state} · ${new Date(item.updatedAt).toLocaleDateString()}\nRevision ${item.revision.slice(0, 8)}`, item.thumbnail?.dataUrl ?? bundledImages[item.id], () => { void open(item) }))
      cursor = result.nextCursor; next.hidden = !cursor
      status.textContent = grid.childElementCount ? '' : query ? 'No matching content.' : 'No saved items yet.'
    } catch (error) { if (active && token === generation) { status.textContent = error instanceof Error ? error.message : 'Could not load content.'; retry.hidden = false } }
  }
  const retry = button('Retry', 'studio-library-retry', () => { retry.hidden = true; void load() }, 'tf-menu-action'); retry.hidden = true
  const submit = button('Search', 'studio-library-search', () => { query = search.value.trim().toLowerCase(); retry.hidden = true; void load() }, 'tf-menu-action')
  search.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); submit.click() } })
  const legacyToggle = button('View legacy card artwork', 'studio-library-legacy', () => { legacy = !legacy; legacyToggle.textContent = legacy ? 'Back to asset library' : 'View legacy card artwork'; legacyNotice.hidden = !legacy; void load() }, 'tf-menu-action')
  const legacyNotice = element('p', '', 'Legacy card artwork can be reused in Racers. Open an item to inspect or edit it.'); legacyNotice.hidden = true
  const createRow = element('div', 'studio-library-controls')
  createRow.append(kind, button('New item', 'studio-library-new', () => { if (kind.value === 'racers') options.onRacers?.(); else options.onNew(kind.value as StudioKind) }, 'tf-menu-action tf-menu-action--primary'))
  const searchRow = element('div', 'studio-library-controls'); searchRow.append(search, submit)
  root.append(element('h3', '', 'Content library'), createRow, element('h4', '', 'Saved items'), searchRow, legacyToggle, legacyNotice, status, grid, next, retry, element('h4', '', 'Bundled skins'), imports)
  return Object.assign(root, { refresh: () => load(), suspend: () => { active = false; generation++ }, resume: () => { active = true } })
}
