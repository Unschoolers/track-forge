import './racerLibrary.css'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import { STUDIO_RARITIES, type StudioSummary } from '@/domain/contentStudio/catalog'
import type { RacerAvatar, RacerDefinition, RacerRecord } from '@/domain/contentStudio/racers'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerPortrait } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import { builtInPortrait, loadRacerPortrait } from './racerEditorArtwork'
import { createRacerEditor } from './racerEditor'
import type { RacerClient } from './racerClient'

type Entry = { label: string; avatar: RacerAvatar; portrait?: string | undefined; record?: RacerRecord; bundled?: CarId; suggestedCards?: RacerDefinition['cards'] }
type Options = { client: RacerClient; addAvatar(): void; editing(value: boolean): void }
const MAX_DIGEST_BYTES = 16

function avatarKey(avatar: RacerAvatar): string {
  if ('starterId' in avatar) return avatar.starterId
  if ('car' in avatar) return `cup:${avatar.car}:${avatar.rarity}`
  return `upload:${avatar.id}`
}

function availableAvatars(assets: readonly StudioSummary[]): Entry[] {
  const entries: Entry[] = assets.map(item => ({
    label: item.label, avatar: { id: item.id, revision: item.revision }, portrait: item.thumbnail?.dataUrl,
  }))
  for (const { id, label } of STARTER_AVATARS) entries.push({ label, avatar: { starterId: id }, portrait: starterAvatarArtwork(id) })
  for (const car of CAR_IDS) {
    const label = car[0]?.toUpperCase() + car.slice(1)
    entries.push({ label: `${label} Racer`, avatar: { car, rarity: 'Common' }, portrait: racerPortrait(car, 'Common'), bundled: car })
  }
  return entries
}

async function stableId(avatar: RacerAvatar): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(avatarKey(avatar)))
  return Array.from(new Uint8Array(digest, 0, MAX_DIGEST_BYTES), byte => byte.toString(16).padStart(2, '0')).join('')
}

/** One tile per racer identity, not per pose or immutable revision. */
async function catalog(records: readonly RacerRecord[], assets: readonly StudioSummary[]): Promise<Entry[]> {
  const entries = new Map<string, Entry>()
  const usedAvatars = new Set<string>()
  const thumbnails = new Map(assets.map(item => [item.revision, item.thumbnail?.dataUrl]))
  for (const record of records) {
    const { id, avatar, label } = record.definition
    if (entries.has(id)) continue
    const portrait = 'id' in avatar ? thumbnails.get(avatar.revision) : builtInPortrait(avatar)
    entries.set(id, { label, avatar, portrait, record })
    usedAvatars.add(avatarKey(avatar))
    for (const variant of Object.values(record.definition.avatarVariants ?? {})) {
      if (variant && 'id' in variant) usedAvatars.add(avatarKey(variant))
    }
  }
  const candidates = await Promise.all(availableAvatars(assets).map(async entry => ({ entry, id: await stableId(entry.avatar) })))
  for (const { entry, id } of candidates) {
    if (!entries.has(id) && !usedAvatars.has(avatarKey(entry.avatar))) entries.set(id, entry)
  }
  return [...entries.values()]
}

/** Suggest existing artwork only when one asset identity matches the exact name and tier.
 * A suggestion never writes a racer or changes an existing published revision. */
function suggestCards(entry: Entry, cards: readonly StudioSummary[]): Entry {
  if (entry.record || entry.bundled) return entry
  const matches = cards.filter(card => card.label.trim().toLowerCase() === entry.label.trim().toLowerCase())
  const suggested: Partial<Record<(typeof STUDIO_RARITIES)[number], { id: string; revision: string }>> = {}
  for (const rarity of STUDIO_RARITIES) {
    const tier = matches.filter(card => card.rarity === rarity)
    const newest = tier[0]
    if (newest && tier.every(card => card.id === newest.id)) suggested[rarity] = { id: newest.id, revision: newest.revision }
  }
  return Object.keys(suggested).length ? { ...entry, suggestedCards: suggested } : entry
}

function applyCardSuggestions(entries: readonly Entry[], records: readonly RacerRecord[], cards: readonly StudioSummary[]): Entry[] {
  const names = new Map<string, number>()
  const used = new Set<string>()
  for (const entry of entries) {
    const name = entry.label.trim().toLowerCase()
    names.set(name, (names.get(name) ?? 0) + 1)
  }
  for (const record of records) {
    for (const source of Object.values(record.definition.cards)) if (source && 'id' in source) used.add(source.id)
  }
  const unlinked = cards.filter(card => !used.has(card.id))
  return entries.map(entry => names.get(entry.label.trim().toLowerCase()) === 1 ? suggestCards(entry, unlinked) : entry)
}

async function definitionFor(entry: Entry): Promise<RacerDefinition> {
  if (entry.record) return entry.record.definition
  const id = await stableId(entry.avatar)
  const base = { id, label: entry.label, avatar: entry.avatar }
  const car = entry.bundled
  if (!car) return { ...base, cards: entry.suggestedCards ?? {} }
  return {
    ...base,
    avatarVariants: { Legendary: { car, rarity: 'Legendary' } },
    cards: { Common: { car, rarity: 'Common' }, Legendary: { car, rarity: 'Legendary' } },
  }
}

function avatarTile(entry: Entry, choose: () => void) {
  const tile = button('', 'racer-open', choose, 'tf-menu-action racer-tile')
  const image = element('img')
  image.alt = ''; image.loading = 'lazy'
  if (entry.portrait) image.src = entry.portrait
  const state = entry.record?.state
  const status = state === 'published' || !state && entry.bundled ? 'Published' : state === 'draft' || entry.suggestedCards ? 'Draft' : 'Unpublished'
  tile.dataset.state = status.toLowerCase()
  tile.append(entry.portrait ? image : element('span', 'racer-initial', entry.label.slice(0, 1)), element('strong', '', entry.label), element('small', '', status))
  return tile
}

function controls(addAvatar: () => void) {
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'; search.placeholder = 'Search racers'; search.setAttribute('aria-label', search.placeholder)
  const add = button('+ New racer', 'racer-add-avatar', addAvatar, 'tf-menu-action tf-menu-action--primary')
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
  let ready: Entry[] = []
  let editor: ReturnType<typeof createRacerEditor> | undefined
  function draw() {
    const query = search.value.trim().toLowerCase()
    const source = filter === 'Cup ready' ? ready : entries
    const matches = source.filter(item => item.label.toLowerCase().includes(query) &&
      (filter !== 'No cards' || !item.bundled && !item.record?.definition.cards.Common && !item.suggestedCards?.Common))
    grid.replaceChildren(...matches.map(item => avatarTile(item, () => { void open(item) })))
    status.textContent = matches.length ? '' : 'No matching racers.'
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
      const portrait = entry.portrait ?? await loadRacerPortrait(options.client, entry.avatar)
      if (token !== generation) return
      editor = createRacerEditor({ client: options.client, definition, portrait, onBack: back, ...(entry.record ? { record: entry.record } : {}) })
      list.hidden = true; options.editing(true); root.append(editor)
      root.closest('.tf-menu-content')?.scrollTo?.(0, 0)
    } catch (error) { if (token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open racer.' }
  }
  async function refresh() {
    if (editor) return
    const token = ++generation
    status.textContent = 'Loading racers…'; retry.hidden = true
    try {
      const [records, assets, cards] = await Promise.all([options.client.listRacers(), options.client.listAssets('avatar'), options.client.listAssets('racer-card')])
      if (token !== generation) return
      const [all, published] = await Promise.all([catalog(records, assets), catalog(records.filter(item => item.state === 'published'), assets)])
      if (token !== generation) return
      entries = applyCardSuggestions(all, records, cards)
      ready = published.filter(entry => entry.record)
      draw()
    } catch (error) {
      if (token !== generation) return
      status.textContent = error instanceof Error ? error.message : 'Could not load racers.'
      retry.hidden = false
    }
  }
  const retry = button('Retry', 'racer-retry', () => { void refresh() }, 'tf-menu-action'); retry.hidden = true
  search.addEventListener('input', draw)
  for (const value of ['All', 'No cards', 'Cup ready']) filters.append(button(value, 'racer-filter', () => { filter = value; draw() }, 'tf-menu-action'))
  list.append(element('h3', '', 'Racers'), row, filters, status, retry, grid); root.append(list)
  return Object.assign(root, {
    refresh, dirty: () => editor?.dirty() ?? false,
    suspend: () => { generation++ }, dispose: () => { generation++; editor?.dispose() },
  })
}

export function studioSections(client: RacerClient, library: import('./studioLibrary').StudioLibrary, addAvatar: () => void) {
  const root = element('div', 'racer-library')
  const tabs = createUiSurface('nav', 'studio-sections', 'dense'); tabs.setAttribute('aria-label', 'Content categories')
  const racers = createRacerLibrary({ client, addAvatar, editing: value => { tabs.hidden = value } })
  const categories = [
    ['Racers', 'racers'], ['Car skins', 'vehicle-skin'], ['Reactions', 'reaction'], ['Toppers', 'topper'],
    ['Backgrounds', 'card-background'],
  ] as const
  type Category = (typeof categories)[number][1] | 'legacy'
  let selected: Category = 'racers'
  const buttons = categories.map(([label, value]) => button(label, `studio-${value}`, () => select(value), 'tf-menu-action'))
  const legacy = button('View racer artwork assets', 'studio-library-legacy', () => select('legacy'), 'tf-menu-action')
  const list = racers.querySelector('.racer-list'); const filters = list?.querySelector('.racer-filters')
  if (list && filters) list.insertBefore(legacy, filters)
  function select(value: Category) {
    selected = value; racers.hidden = value !== 'racers'; library.hidden = value === 'racers'
    buttons.forEach((item, index) => { item.setAttribute('aria-pressed', String(value === categories[index]?.[1] || value === 'legacy' && index === 0)) })
    if (value === 'racers') library.suspend()
    else { racers.suspend(); library.setCategory(value) }
    void resume()
  }
  function resume() {
    if (selected === 'racers') return racers.refresh()
    library.resume(); return library.refresh()
  }
  library.hidden = true; buttons[0]?.setAttribute('aria-pressed', 'true')
  for (const item of buttons.slice(1)) item.setAttribute('aria-pressed', 'false')
  tabs.append(...buttons); root.append(tabs, library, racers)
  return Object.assign(root, {
    refresh: resume, dirty: racers.dirty,
    suspend: () => { racers.suspend(); library.suspend() },
    dispose: () => { racers.dispose(); library.suspend() },
  })
}
