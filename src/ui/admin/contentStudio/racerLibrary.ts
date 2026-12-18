import './racerLibrary.css'
import { CAR_IDS } from '@/domain/carId'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import type { RacerAvatar, RacerDefinition, RacerRecord } from '@/domain/contentStudio/racers'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerPortrait } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRacerEditor } from './racerEditor'
import type { RacerClient } from './racerClient'

type Entry = { label: string; avatar: RacerAvatar; portrait?: string | undefined; record?: RacerRecord }
type Options = { client: RacerClient; addAvatar(): void; editing(value: boolean): void }
const MAX_DIGEST_BYTES = 16

function avatarKey(avatar: RacerAvatar): string {
  if ('starterId' in avatar) return avatar.starterId
  if ('car' in avatar) return `cup:${avatar.car}:${avatar.rarity}`
  return `upload:${avatar.id}`
}

function builtInPortrait(avatar: RacerAvatar): string | undefined {
  if ('starterId' in avatar) return starterAvatarArtwork(avatar.starterId)
  if ('car' in avatar) return racerPortrait(avatar.car, avatar.rarity)
  return undefined
}

function availableAvatars(assets: readonly StudioSummary[]): Entry[] {
  const entries: Entry[] = assets.map(item => ({
    label: item.label, avatar: { id: item.id, revision: item.revision }, portrait: item.thumbnail?.dataUrl,
  }))
  for (const { id, label } of STARTER_AVATARS) entries.push({ label, avatar: { starterId: id }, portrait: starterAvatarArtwork(id) })
  for (const car of CAR_IDS) {
    for (const rarity of ['Common', 'Legendary'] as const) {
      const label = car[0]?.toUpperCase() + car.slice(1)
      entries.push({ label: `${label} · ${rarity}`, avatar: { car, rarity }, portrait: racerPortrait(car, rarity) })
    }
  }
  return entries
}

/** One entry per avatar. Previous immutable publications remain addressable by Cups. */
function catalog(records: readonly RacerRecord[], assets: readonly StudioSummary[]): Entry[] {
  const entries = new Map<string, Entry>()
  const thumbnails = new Map(assets.map(item => [item.revision, item.thumbnail?.dataUrl]))
  for (const record of records) {
    const { avatar, label } = record.definition
    const key = avatarKey(avatar)
    const portrait = 'id' in avatar ? thumbnails.get(avatar.revision) : builtInPortrait(avatar)
    if (!entries.has(key)) entries.set(key, { label, avatar, portrait, record })
  }
  for (const entry of availableAvatars(assets)) {
    const key = avatarKey(entry.avatar)
    if (!entries.has(key)) entries.set(key, entry)
  }
  return [...entries.values()]
}

async function definitionFor(entry: Entry): Promise<RacerDefinition> {
  if (entry.record) return entry.record.definition
  const key = avatarKey(entry.avatar)
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))
  const id = Array.from(new Uint8Array(digest, 0, MAX_DIGEST_BYTES), byte => byte.toString(16).padStart(2, '0')).join('')
  return { id, label: entry.label, avatar: entry.avatar, cards: {} }
}

function avatarTile(entry: Entry, choose: () => void) {
  const tile = button('', 'racer-open', choose, 'tf-menu-action racer-tile')
  const image = element('img')
  image.alt = ''; image.loading = 'lazy'
  if (entry.portrait) image.src = entry.portrait
  const state = entry.record?.state
  const status = state === 'published' ? 'Cup ready' : state === 'draft' ? 'Edit draft' : 'Add cards'
  tile.dataset.state = state ?? 'empty'
  tile.append(entry.portrait ? image : element('span', 'racer-initial', entry.label.slice(0, 1)), element('strong', '', entry.label), element('small', '', status))
  return tile
}

function controls(addAvatar: () => void) {
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'; search.placeholder = 'Search avatars'; search.setAttribute('aria-label', search.placeholder)
  const add = button('Add avatar', 'racer-add-avatar', addAvatar, 'tf-menu-action')
  const row = element('div', 'racer-tools')
  row.append(search, add)
  const filters = element('div', 'racer-filters')
  const grid = element('div', 'racer-grid')
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  return { row, search, filters, grid, status }
}

export function createRacerLibrary(options: Options) {
  const root = createUiSurface('section', 'racer-library', 'dense')
  const list = element('div', 'racer-list')
  const { row, search, filters, grid, status } = controls(options.addAvatar)
  let entries: Entry[] = [], filter = 'All', generation = 0
  let editor: ReturnType<typeof createRacerEditor> | undefined
  function draw() {
    const query = search.value.trim().toLowerCase()
    const matches = entries.filter(item => item.label.toLowerCase().includes(query) && (
      filter === 'All' || (filter === 'No cards' ? !item.record?.definition.cards.Common : item.record?.state === 'published')))
    grid.replaceChildren(...matches.map(item => avatarTile(item, () => { void open(item) })))
    status.textContent = matches.length ? '' : 'No matching avatars.'
    for (const item of filters.querySelectorAll('button')) item.setAttribute('aria-pressed', String(item.textContent === filter))
  }
  function back() {
    editor?.dispose(); editor?.remove(); editor = undefined
    options.editing(false); list.hidden = false
    void refresh()
  }
  async function open(entry: Entry) {
    const token = ++generation
    try {
      const definition = await definitionFor(entry)
      let portrait = entry.portrait
      if (!portrait && 'id' in entry.avatar) {
        const { content } = await options.client.readAsset(entry.avatar)
        if (content.kind === 'avatar' && content.artwork.type === 'upload') portrait = content.artwork.dataUrl
      }
      if (token !== generation) return
      if (!portrait) throw new Error('Avatar artwork unavailable.')
      editor = createRacerEditor({ client: options.client, definition, portrait, onBack: back, ...(entry.record ? { record: entry.record } : {}) })
      list.hidden = true; options.editing(true); root.append(editor)
      root.closest('.tf-menu-content')?.scrollTo?.(0, 0)
    } catch (error) { if (token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open racer.' }
  }
  async function refresh() {
    if (editor) return
    const token = ++generation
    status.textContent = 'Loading avatars…'; retry.hidden = true
    try {
      const [records, assets] = await Promise.all([options.client.listRacers(), options.client.listAssets('avatar')])
      if (token !== generation) return
      entries = catalog(records, assets); draw()
    } catch (error) {
      if (token !== generation) return
      status.textContent = error instanceof Error ? error.message : 'Could not load racers.'
      retry.hidden = false
    }
  }
  const retry = button('Retry', 'racer-retry', () => { void refresh() }, 'tf-menu-action'); retry.hidden = true
  search.addEventListener('input', draw)
  for (const value of ['All', 'No cards', 'Cup ready']) filters.append(button(value, 'racer-filter', () => { filter = value; draw() }, 'tf-menu-action'))
  list.append(row, filters, status, retry, grid); root.append(list)
  return Object.assign(root, {
    refresh, dirty: () => editor?.dirty() ?? false,
    suspend: () => { generation++ }, dispose: () => { generation++; editor?.dispose() },
  })
}

export function studioSections(client: RacerClient, library: import('./studioLibrary').StudioLibrary, addAvatar: () => void) {
  const root = element('div', 'racer-library')
  const tabs = createUiSurface('nav', 'studio-sections', 'dense')
  tabs.setAttribute('aria-label', 'Content sections')
  const racers = createRacerLibrary({ client, addAvatar, editing: value => { tabs.hidden = value } })
  const browse = button('Asset library', 'studio-assets', () => select(false), 'tf-menu-action')
  const edit = button('Racers', 'studio-racers', () => select(true), 'tf-menu-action')
  function select(showRacers: boolean) {
    racers.hidden = !showRacers; library.hidden = showRacers
    browse.setAttribute('aria-pressed', String(!showRacers))
    edit.setAttribute('aria-pressed', String(showRacers))
    if (showRacers) library.suspend()
    else racers.suspend()
    void resume()
  }
  function resume() {
    if (!racers.hidden) return racers.refresh()
    library.resume()
    return library.refresh()
  }
  racers.hidden = true
  browse.setAttribute('aria-pressed', 'true')
  edit.setAttribute('aria-pressed', 'false')
  tabs.append(browse, edit)
  root.append(tabs, library, racers)
  return Object.assign(root, {
    refresh: resume, dirty: racers.dirty,
    suspend: () => { racers.suspend(); library.suspend() },
    dispose: () => { racers.dispose(); library.suspend() },
  })
}
