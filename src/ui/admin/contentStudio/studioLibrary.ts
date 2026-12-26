import { factoryPaintId } from '@/domain/progression/paintColors'
import { decodePaintImage, paintedImage } from './studioPaint'
import './studioLibrary.css'
import { SEASONAL_VEHICLE_ART } from '@/presentation/vehicleBitmapArt'
import { BUILT_IN_BACKGROUNDS, cardBackgroundUrl } from '@/presentation/cardBackground'
import { bundledStudioSkins, LEGACY_STUDIO_THUMBNAIL_DIMENSION, STUDIO_THUMBNAIL_DIMENSION, STUDIO_THUMBNAIL_DATA_LIMIT, decodeStudioRecord, decodeStudioSummary, type StudioContent, type StudioKind, type StudioRecord, type StudioSummary, type StudioThumbnail } from '@/domain/contentStudio/catalog'
import { TOPPER_COLORS } from '@/application/multiplayer/playerIdentity'
import { bundledStudioCosmetics } from '@/domain/contentStudio/bundledCosmetics'
import { createBundledReactionVisual } from './studioBundledReaction'
import { createBundledTopperVisual } from './studioBundledTopper'
import { button, createUiSurface, element } from '@/ui/dom'

const ROUTE = 'content-studio'
const REVISION_LENGTH = 8
const labels: Record<StudioKind, string> = {
  'vehicle-skin': 'Vehicle skin', avatar: 'Avatar', 'racer-card': 'Racer card',
  reaction: 'Reaction', topper: 'Topper', 'card-background': 'Card background',
}
const bundledImages: Record<string, string> = Object.fromEntries(Object.entries(SEASONAL_VEHICLE_ART).map(([id, art]) => [id, art.url]))
type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
export type AssetCategory = 'vehicle-skin' | 'reaction' | 'topper' | 'card-background' | 'legacy'
const sections: Record<AssetCategory, { title: string; add: string; notice?: string }> = {
  'vehicle-skin': { title: 'Car skins', add: '+ New skin' },
  reaction: { title: 'Reactions', add: '+ New reaction' },
  topper: { title: 'Toppers', add: '+ New topper' },
  'card-background': { title: 'Card backgrounds', add: '+ New background', notice: 'Publish portrait scenes for Cup and Season Pass cards, or 16:9 images for the startup promotion.' },
  legacy: { title: 'Racer artwork assets', add: '', notice: 'Avatar and card artwork can be reused in Racers. Open an item to inspect or edit it.' },
}
export interface StudioLibrary extends HTMLElement { refresh(): Promise<void>; suspend(): void; resume(): void; setCategory(category: AssetCategory): void }

export async function createStudioThumbnail(content: StudioContent): Promise<StudioThumbnail | undefined> {
  if (content.artwork.type !== 'upload') return undefined
  const image = new Image()
  await new Promise<void>((resolve, reject) => { image.onload = () => resolve(); image.onerror = () => reject(new Error('Could not decode thumbnail artwork.')); image.src = content.artwork.type === 'upload' ? content.artwork.dataUrl : '' })
  const columns = content.kind === 'reaction' ? content.columns ?? content.frames ?? 1 : 1
  const rows = content.kind === 'reaction' ? Math.ceil((content.frames ?? 1) / columns) : 1
  const width = image.naturalWidth / columns, height = image.naturalHeight / rows
  const large = content.kind === 'vehicle-skin' || content.kind === 'card-background'
  const maxDimension = large ? STUDIO_THUMBNAIL_DIMENSION : LEGACY_STUDIO_THUMBNAIL_DIMENSION
  const scale = Math.min(1, maxDimension / width, maxDimension / height)
  const canvas = document.createElement('canvas')
  canvas.width = Math.max(1, Math.round(width * scale)); canvas.height = Math.max(1, Math.round(height * scale))
  const context = canvas.getContext('2d')
  if (!context) throw new Error('Thumbnail creation is unavailable.')
  const mask = content.artwork.paintMask
  const bitmap = mask ? await paintedImage(image, content.car, await decodePaintImage(mask), factoryPaintId(content.car)) : image
  context.imageSmoothingQuality = 'high'
  context.drawImage(bitmap, 0, 0, width, height, 0, 0, canvas.width, canvas.height)
  const qualities = large ? [0.95, 0.9, 0.85, 0.7] : [0.7]
  const limit = large ? STUDIO_THUMBNAIL_DATA_LIMIT : 32 * 1024
  for (const quality of qualities) {
    const dataUrl = canvas.toDataURL('image/webp', quality)
    if (dataUrl.length <= limit) return { dataUrl, width: canvas.width, height: canvas.height }
  }
  return undefined
}
function page(value: unknown): { items: StudioSummary[]; nextCursor?: string } {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('Invalid studio list')
  const cursor = 'nextCursor' in value ? value.nextCursor : undefined
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 8192)) throw new Error('Invalid studio cursor')
  return { items: value.items.map(decodeStudioSummary), ...(cursor === undefined ? {} : { nextCursor: cursor }) }
}
function card(title: string, detail: string, image: string | undefined, action?: () => void): HTMLElement {
  const node = action ? button('', 'studio-library-card', action, 'tf-menu-action studio-library-card')
    : createUiSurface('article', 'studio-library-card', 'artwork')
  if (image) { const img = element('img'); img.src = image; img.alt = ''; node.append(img) }
  else node.append(element('span', 'studio-library-placeholder', 'Artwork unavailable'))
  node.append(element('strong', '', title), element('span', '', detail))
  return node
}
function addGameBackgrounds(grid: HTMLElement, query: string): void {
  for (const { id, label } of BUILT_IN_BACKGROUNDS) {
    if (`${label} ${id} card background`.toLowerCase().includes(query)) grid.append(card(label, 'Built-in', cardBackgroundUrl(id)))
  }
}
function libraryStatus(grid: HTMLElement, query: string, category: AssetCategory): string {
  if (!grid.childElementCount) return query ? 'No matching content.' : 'No saved items yet.'
  if (category === 'card-background' && !query && !grid.querySelector('button')) return 'No uploads yet. Both built-in scenes are ready to use.'
  return ''
}
function addGameSkins(grid: HTMLElement, seen: Set<string>, query: string, onImport: (content: StudioContent) => void): void {
  for (const skin of bundledStudioSkins().filter(item => !seen.has(item.id) && `${item.label} ${item.id} vehicle skin`.toLowerCase().includes(query))) {
    grid.append(card(skin.label, 'Published', bundledImages[skin.id], () => onImport(skin)))
  }
}
function addGameCosmetics(grid: HTMLElement, seen: Set<string>, query: string, category: AssetCategory, onImport: (content: StudioContent) => void): void {
  for (const item of bundledStudioCosmetics()) {
    if (item.kind !== category || seen.has(item.id) || !`${item.label} ${item.id} ${item.kind}`.toLowerCase().includes(query)) continue
    const node = card(item.label, item.kind === 'topper' ? `Published · ${Object.keys(TOPPER_COLORS).length} colors` : 'Published', undefined, () => onImport(item))
    node.dataset.bundledCosmetic = item.id
    const visual = item.kind === 'reaction' ? createBundledReactionVisual(item.id, true) : createBundledTopperVisual(item.id)
    if (visual) { visual.classList.add('studio-library-bundled-visual'); node.firstElementChild?.replaceWith(visual) }
    grid.append(node)
  }
}
function matchesCategory(item: StudioSummary, category: AssetCategory): boolean {
  return category === 'legacy' ? item.kind === 'racer-card' || item.kind === 'avatar' : item.kind === category
}
type SavedTile = { item: StudioSummary; node: HTMLElement }
function itemDetail(item: StudioSummary, category: AssetCategory): string {
  const status = `${item.state === 'published' ? 'Published' : 'Draft'} · ${new Date(item.updatedAt).toLocaleDateString()}`
  const description = item.kind === 'card-background' ? '' : `${labels[item.kind]} · ${item.rarity}\n`
  const revision = category === 'legacy' || category === 'card-background' ? `\nRevision ${item.revision.slice(0, REVISION_LENGTH)}` : ''
  return `${description}${status}${revision}`
}
function tileKey(item: StudioSummary): string {
  return item.kind === 'card-background' ? `${item.id}@${item.revision}` : item.id
}
function appendSavedItems(grid: HTMLElement, items: StudioSummary[], category: AssetCategory, seenIds: Set<string>, open: (item: StudioSummary) => Promise<void>): SavedTile[] {
  const tiles: SavedTile[] = []
  for (const item of items.filter(item => matchesCategory(item, category) && !seenIds.has(tileKey(item)))) {
    seenIds.add(tileKey(item))
    grid.querySelector(`[data-bundled-cosmetic="${item.id}"]`)?.remove()
    const node = card(item.label, itemDetail(item, category), item.thumbnail?.dataUrl ?? bundledImages[item.id], () => { void open(item) })
    grid.append(node); tiles.push({ item, node })
  }
  return tiles
}
async function readSavedItem(request: Request, item: StudioSummary): Promise<StudioRecord> {
  const response = await request({ action: 'read', id: item.id, revision: item.revision }, ROUTE)
  if (!response || typeof response !== 'object' || !('record' in response)) throw new Error('Invalid studio response')
  const record = decodeStudioRecord(response.record)
  if (record.content.id !== item.id || record.content.kind !== item.kind || record.revision !== item.revision) throw new Error('Unexpected content revision.')
  return record
}

function needsThumbnailUpgrade(item: StudioSummary): boolean {
  return item.kind === 'vehicle-skin' && item.state === 'published' && !bundledImages[item.id] &&
    Math.max(item.thumbnail?.width ?? 0, item.thumbnail?.height ?? 0) <= LEGACY_STUDIO_THUMBNAIL_DIMENSION
}

async function refreshThumbnail(request: Request, item: StudioSummary, current: () => boolean): Promise<StudioThumbnail | undefined> {
  const record = await readSavedItem(request, item)
  if (!current() || record.state !== 'published' || record.content.artwork.type !== 'upload') return undefined
  if (record.thumbnail && !needsThumbnailUpgrade({ ...item, thumbnail: record.thumbnail })) return record.thumbnail
  const thumbnail = await createStudioThumbnail(record.content)
  if (!current() || !thumbnail) return undefined
  if (record.thumbnail && Math.max(thumbnail.width, thumbnail.height) <= Math.max(record.thumbnail.width, record.thumbnail.height)) return record.thumbnail
  const response = await request({ action: 'save', content: record.content, thumbnail }, ROUTE)
  if (!response || typeof response !== 'object' || !('record' in response)) throw new Error('Invalid thumbnail response.')
  const saved = decodeStudioRecord(response.record)
  if (saved.revision !== record.revision || saved.content.id !== item.id || saved.state !== 'published') throw new Error('Unexpected thumbnail revision.')
  return saved.thumbnail
}

function displayThumbnail(node: HTMLElement, thumbnail: StudioThumbnail): void {
  const img = element('img')
  img.src = thumbnail.dataUrl; img.alt = ''
  node.firstElementChild?.replaceWith(img)
}

function listRoute(category: AssetCategory, query: string, cursor?: string): string {
  const params = new URLSearchParams()
  if (category !== 'legacy') params.set('kind', category)
  if (query) params.set('search', query)
  if (cursor) params.set('cursor', cursor)
  return params.size ? `${ROUTE}?${params}` : ROUTE
}
export function createStudioLibrary(options: { request: Request; onOpen: (record: StudioRecord) => void; onNew: (kind: StudioKind) => void; onImport: (content: StudioContent) => void; onRacers?: () => void }): StudioLibrary {
  const root = createUiSurface('section', 'studio-library', 'dense')
  const status = element('p', 'admin-status'); status.setAttribute('role', 'status')
  const search = element('input', 'admin-announcement-input'); search.type = 'search'; search.maxLength = 80; search.placeholder = 'Search name, ID or kind'; search.setAttribute('aria-label', 'Search content')
  const grid = element('div', 'studio-library-grid')
  let active = true, generation = 0, cursor: string | undefined
  let query = '', category: AssetCategory = 'vehicle-skin'
  const seenIds = new Set<string>()
  const next = button('More results', 'studio-library-next', () => { if (cursor) void load(cursor) }, 'tf-menu-action'); next.hidden = true
  async function open(item: StudioSummary): Promise<void> {
    const token = ++generation; status.textContent = 'Opening content…'
    try {
      const record = await readSavedItem(options.request, item)
      if (active && token === generation) { status.textContent = ''; options.onOpen(record) }
    } catch (error) { if (active && token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open content.' }
  }
  async function upgradeTiles(tiles: SavedTile[], token: number): Promise<void> {
    const current = () => active && token === generation
    for (const { item, node } of tiles.filter(tile => needsThumbnailUpgrade(tile.item))) {
      if (!current()) return
      const thumbnail = await refreshThumbnail(options.request, item, current)
      if (thumbnail && current()) displayThumbnail(node, thumbnail)
    }
  }
  async function load(after?: string): Promise<void> {
    const token = ++generation; status.textContent = 'Loading content…'; next.hidden = true
    if (!after) {
      grid.replaceChildren(); seenIds.clear(); cursor = undefined; retry.hidden = true
      if (category === 'card-background') addGameBackgrounds(grid, query)
    }
    try {
      const result = page(await options.request(undefined, listRoute(category, query, after)))
      if (!active || token !== generation) return
      const tiles = appendSavedItems(grid, result.items, category, seenIds, open)
      cursor = result.nextCursor; next.hidden = !cursor
      if (!cursor && category === 'vehicle-skin') addGameSkins(grid, seenIds, query, options.onImport)
      if (!after && (category === 'reaction' || category === 'topper')) addGameCosmetics(grid, seenIds, query, category, options.onImport)
      status.textContent = libraryStatus(grid, query, category)
      await upgradeTiles(tiles, token)
    } catch (error) { if (active && token === generation) { status.textContent = error instanceof Error ? error.message : 'Could not load content.'; retry.hidden = false } }
  }
  const retry = button('Retry', 'studio-library-retry', () => { retry.hidden = true; void load() }, 'tf-menu-action'); retry.hidden = true
  const submit = button('Search', 'studio-library-search', () => { query = search.value.trim().toLowerCase(); retry.hidden = true; void load() }, 'tf-menu-action')
  search.addEventListener('keydown', event => { if (event.key === 'Enter') { event.preventDefault(); submit.click() } })
  const heading = element('h3')
  const notice = element('p', 'admin-muted')
  const newItem = button('', 'studio-library-new', () => { if (category !== 'legacy') options.onNew(category) }, 'tf-menu-action tf-menu-action--primary')
  function setCategory(value: AssetCategory) {
    category = value; query = ''; search.value = ''
    grid.dataset.category = value
    const section = sections[value]
    heading.textContent = section.title; newItem.textContent = section.add; newItem.hidden = !section.add
    notice.textContent = section.notice ?? ''; notice.hidden = !section.notice
  }
  const searchRow = element('div', 'studio-library-controls'); searchRow.append(search, submit)
  const header = element('header', 'studio-library-header'); header.append(heading, newItem)
  root.append(header, searchRow, notice, status, grid, next, retry)
  setCategory('vehicle-skin')
  return Object.assign(root, { setCategory, refresh: () => load(), suspend: () => { active = false; generation++ }, resume: () => { active = true } })
}
