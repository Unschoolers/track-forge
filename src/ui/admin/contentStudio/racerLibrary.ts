import { legendaryIdentity, racerIdentity, racerVersion } from './racerIdentity'
import { createArtworkManager } from './artworkManager'
import './racerLibrary.css'
import { BUNDLED_RACERS, starterDrivers } from '@/domain/dialogue/identity'
import { CAR_IDS, type CarId } from '@/domain/carId'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import { STUDIO_RARITIES, type StudioSummary } from '@/domain/contentStudio/catalog'
import type { RacerAvatar, RacerDefinition, RacerRecord } from '@/domain/contentStudio/racers'
import { WINTER_DRIVER_LABEL } from '@/domain/progression/winterCards'
import { FORGE_PASS } from '@/domain/progression/winterEdition'
import { winterPortrait } from '@/presentation/winterArtwork'
import { starterAvatarArtwork } from '@/presentation/starterAvatarArtwork'
import { racerPortrait } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import { builtInPortrait, loadRacerPortrait } from './racerEditorArtwork'
import { winterCupAssetCar, winterCupId } from './winterCupCopy'
import { createRacerArtworkSets } from './racerArtworkSets'
import { createRacerEditor } from './racerEditor'
import type { createRacerRigEditor } from './racerRigEditor'
import type { RacerClient } from './racerClient'

type Entry = { racerId?: string; label: string; avatar: RacerAvatar; portrait?: string | undefined; record?: RacerRecord; bundled?: CarId; suggestedCards?: RacerDefinition['cards'] }
type Options = { client: RacerClient; addAvatar(): void; editing(value: boolean): void }
const MAX_DIGEST_BYTES = 16

function avatarKey(avatar: RacerAvatar): string {
  if ('starterId' in avatar) return avatar.starterId
  if ('car' in avatar) return `cup:${avatar.car}:${avatar.rarity}`
  return `upload:${avatar.id}`
}

function availableAvatars(assets: readonly StudioSummary[]): Entry[] {
  const entries: Entry[] = assets.filter(item => !winterCupAssetCar(item.id)).map(item => ({
    label: item.label, avatar: { id: item.id, revision: item.revision }, portrait: item.thumbnail?.dataUrl,
  }))
  for (const car of CAR_IDS) {
    const label = WINTER_DRIVER_LABEL[car]
    entries.push({ label: `${label} Racer`, avatar: { car, rarity: 'Common' }, portrait: racerPortrait(car, 'Common'), bundled: car })
  }
  for (const { id, label } of STARTER_AVATARS) entries.push({ label, avatar: { starterId: id }, portrait: starterAvatarArtwork(id) })
  return entries
}

async function stableId(avatar: RacerAvatar): Promise<string> {
  if ('car' in avatar) return BUNDLED_RACERS[avatar.car]
  if ('starterId' in avatar) {
    const driver = starterDrivers.find(item => item.starter === avatar.starterId)
    if (driver) return driver.id
  }
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(avatarKey(avatar)))
  return Array.from(new Uint8Array(digest, 0, MAX_DIGEST_BYTES), byte => byte.toString(16).padStart(2, '0')).join('')
}

type Candidate = { entry: Entry; id: string }

/** Older poses are still part of the racer even after its active avatar changes. */
function linkedAvatars(records: readonly RacerRecord[]) {
  const used = new Set<string>()
  for (const { definition } of records) {
    used.add(avatarKey(definition.avatar))
    for (const variant of Object.values(definition.avatarVariants ?? {})) {
      if (variant && 'id' in variant) used.add(avatarKey(variant))
    }
  }
  return used
}

/** One tile per racer identity, grouping all artwork and immutable revisions. */
function catalog(records: readonly RacerRecord[], assets: readonly StudioSummary[], candidates: Candidate[]): Entry[] {
  const entries = new Map<string, Entry>()
  const usedAvatars = linkedAvatars(records)
  const thumbnails = new Map(assets.map(item => [item.revision, item.thumbnail?.dataUrl]))
  for (const record of records) {
    const { id, avatar, label } = record.definition
    if (entries.has(id) || CAR_IDS.some(car => id === winterCupId(car))) continue
    const portrait = 'id' in avatar ? thumbnails.get(avatar.revision) : builtInPortrait(avatar)
    entries.set(id, { label, avatar, portrait, record })
  }
  for (const { entry, id } of candidates) {
    const saved = entries.get(id)
    if (entry.bundled) {
      // A saved vehicle racer keeps its Winter set even after changing its portrait or name.
      entries.set(id, saved ? { ...saved, bundled: entry.bundled } : entry)
    } else if (!saved && !usedAvatars.has(avatarKey(entry.avatar))) entries.set(id, entry)
  }
  return [...entries].map(([racerId, entry]) => ({ ...entry, racerId }))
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
  const id = entry.racerId ?? await stableId(entry.avatar)
  const base = { id, label: entry.label, avatar: entry.avatar }
  const car = entry.bundled
  if (!car) return { ...base, cards: entry.suggestedCards ?? {} }
  return {
    ...base,
    avatarVariants: { Legendary: { car, rarity: 'Legendary' } },
    cards: { Common: { car, rarity: 'Common' }, Legendary: { car, rarity: 'Legendary' } },
  }
}

function matchesRacer(entry: Entry, query: string): boolean {
  if (entry.label.toLowerCase().includes(query) || entry.racerId?.toLowerCase().includes(query)) return true
  if (entry.record && [racerVersion(entry.record), legendaryIdentity(entry.record)].join(' ').toLowerCase().includes(query)) return true
  const car = entry.bundled
  return !!car && `${car} racer ${FORGE_PASS.title} Christmas`.toLowerCase().includes(query)
}

function portraitStack(entry: Entry): HTMLElement {
  const main = entry.portrait ? element('img') : element('span', 'racer-initial', entry.label.slice(0, 1))
  if (entry.portrait && main instanceof HTMLImageElement) {
    main.alt = ''
    main.loading = 'lazy'
    main.src = entry.portrait
  }
  if (!entry.bundled) return main
  const portraits = element('span', 'racer-portrait-stack')
  const winter = element('img')
  winter.alt = ''
  winter.loading = 'lazy'
  winter.src = winterPortrait(entry.bundled, 'Common')
  portraits.append(main, winter)
  return portraits
}

function avatarTile(entry: Entry, choose: () => void) {
  const tile = button('', 'racer-open', choose, 'tf-menu-action racer-tile')
  const state = entry.record?.state
  const status = state === 'published' || !state && entry.bundled ? 'Published' : state === 'draft' || entry.suggestedCards ? 'Draft' : 'Unpublished'
  tile.dataset.state = status.toLowerCase()
  const art = element('span', 'racer-tile-art')
  art.setAttribute('aria-hidden', 'true')
  art.append(portraitStack(entry))
  tile.append(art, element('strong', '', entry.label))
  if (entry.racerId) tile.append(element('span', 'racer-sets-label racer-id', entry.record ? racerVersion(entry.record) : racerIdentity({ id: entry.racerId })))
  if (entry.bundled) tile.append(element('span', 'racer-sets-label', `Cup · ${FORGE_PASS.title}`))
  tile.append(element('small', '', status))
  return tile
}

function controls(addAvatar: () => void) {
  const search = element('input', 'admin-announcement-input')
  search.type = 'search'; search.placeholder = 'Search racers'; search.setAttribute('aria-label', search.placeholder)
  const add = button('+ New racer', 'racer-add-avatar', addAvatar, 'tf-menu-action tf-menu-action--primary')
  const row = element('div', 'racer-tools')
  row.append(search, add)
  const filters = element('div', 'racer-filters')
  filters.setAttribute('role', 'group')
  filters.setAttribute('aria-label', 'Filter racers')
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
  let records: readonly RacerRecord[] = []
  let editor: (HTMLElement & { dirty(): boolean; dispose(): void }) | undefined
  function draw() {
    const query = search.value.trim().toLowerCase()
    const source = filter === 'Cup ready' ? ready : entries
    const matches = source.filter(item => matchesRacer(item, query) &&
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
      const cup = createRacerEditor({ client: options.client, definition, portrait, onBack: back, ...(entry.record ? { record: entry.record } : {}) })
      editor = entry.bundled ? createRacerArtworkSets(options.client, entry.bundled, cup, records) : cup
      list.hidden = true; options.editing(true); root.append(editor)
      root.closest('.tf-menu-content')?.scrollTo?.(0, 0)
    } catch (error) { if (token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open racer.' }
  }
  async function refresh() {
    if (editor) return
    const token = ++generation
    status.textContent = 'Loading racers…'; retry.hidden = true
    try {
      const [latest, assets, cards] = await Promise.all([options.client.listRacers(), options.client.listAssets('avatar'), options.client.listAssets('racer-card')])
      if (token !== generation) return
      const candidates = await Promise.all(availableAvatars(assets).map(async entry => ({ entry, id: await stableId(entry.avatar) })))
      if (token !== generation) return
      records = latest
      entries = applyCardSuggestions(catalog(records, assets, candidates), records, cards)
      const published = catalog(records.filter(item => item.state === 'published'), assets, candidates)
      ready = published.filter(entry => entry.record || entry.bundled)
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
  list.append(row, filters, status, retry, grid); root.append(list)
  return Object.assign(root, {
    refresh, dirty: () => editor?.dirty() ?? false,
    suspend: () => { generation++ }, dispose: () => { generation++; editor?.dispose() },
  })
}

function createLazyRigSection(client: RacerClient, host: HTMLElement, manage: (key: string) => void) {
  let editor: ReturnType<typeof createRacerRigEditor> | undefined
  let generation = 0
  const status = element('p', 'admin-status')
  status.setAttribute('role', 'status')
  status.hidden = true
  host.append(status)
  function suspend() { generation++; editor?.suspend(); status.hidden = true }
  async function refresh(key?: string) {
    if (editor) return editor.refresh(key)
    const token = ++generation
    status.hidden = false
    status.textContent = 'Loading rig editor…'
    try {
      const { createRacerRigEditor } = await import('./racerRigEditor')
      if (token !== generation) return
      editor = createRacerRigEditor(client, manage)
      host.append(editor)
      status.hidden = true
      await editor.refresh(key)
    } catch (error) {
      if (token === generation) status.textContent = error instanceof Error ? error.message : 'Could not open rig editor. Try again.'
    }
  }
  return {
    refresh, suspend,
    visible: (show: boolean) => { if (editor) editor.hidden = !show; if (!show) suspend() },
    dirty: () => editor?.dirty() ?? false,
    dispose: () => { suspend(); editor?.dispose(); editor?.remove() },
  }
}

export function studioSections(client: RacerClient, library: import('./studioLibrary').StudioLibrary, addAvatar: () => void) {
  const root = element('div', 'racer-library')
  const tabs = createUiSurface('nav', 'studio-sections', 'dense'); tabs.setAttribute('aria-label', 'Content categories')
  const racers = createRacerLibrary({ client, addAvatar, editing: value => { tabs.hidden = value } })
  const categories = [
    ['Racers', 'racers'], ['Artwork & rigs', 'artwork'], ['Rig editor', 'racer-rigs'], ['Car skins', 'vehicle-skin'], ['Reactions', 'reaction'], ['Toppers', 'topper'],
    ['Backgrounds', 'card-background'], ['Racer artwork assets', 'legacy'],
  ] as const
  type Category = (typeof categories)[number][1]
  let selected: Category = 'racers'
  const rigs = createLazyRigSection(client, root, key => select('artwork', key))
  const manager = createArtworkManager(client, key => select('racer-rigs', key), () => rigs.dirty())
  manager.hidden = true
  const picker = element('select', 'studio-category-picker')
  picker.setAttribute('aria-label', 'Content category')
  for (const [label, value] of categories) picker.append(new Option(label, value))
  picker.addEventListener('change', () => {
    const category = categories[picker.selectedIndex]?.[1]
    if (category) select(category)
  })
  const desktop = element('div', 'studio-category-buttons')
  const buttons = categories.filter(([, value]) => value !== 'legacy').map(([label, value]) => {
    const control = button(label, `studio-${value}`, () => select(value), 'tf-menu-action')
    control.setAttribute('aria-pressed', String(value === selected))
    desktop.append(control)
    return { control, value }
  })
  const legacy = button('Edit source files', 'studio-library-legacy', () => select('legacy'), 'tf-menu-action studio-legacy-link')
  const manage = button('Manage artwork & rigs', 'manage-artwork', () => select('artwork'), 'tf-menu-action')
  racers.querySelector('.racer-filters')?.insertAdjacentElement('afterend', manage)
  manager.append(legacy)
  function select(value: Category, key?: string) {
    manager.hidden = value !== 'artwork'
    manager.suspend()
    selected = value
    racers.hidden = value !== 'racers'
    library.hidden = value === 'racers' || value === 'racer-rigs' || value === 'artwork'
    rigs.visible(value === 'racer-rigs')
    picker.value = value
    const activeButton = value === 'legacy' ? 'racers' : value
    for (const item of buttons) item.control.setAttribute('aria-pressed', String(item.value === activeButton))
    if (value !== 'racers') racers.suspend()
    if (value === 'racers' || value === 'racer-rigs' || value === 'artwork') library.suspend()
    else library.setCategory(value)
    void resume(key)
  }
  async function resume(key?: string) {
    if (selected === 'artwork') return manager.refresh(key)
    if (selected === 'racers') return racers.refresh()
    if (selected === 'racer-rigs') return rigs.refresh(key)
    library.resume()
    return library.refresh()
  }
  library.hidden = true; tabs.append(picker, desktop); root.append(tabs, library, racers, manager)
  return Object.assign(root, {
    refresh: resume, dirty: () => racers.dirty() || rigs.dirty(),
    suspend: () => { racers.suspend(); library.suspend(); rigs.suspend(); manager.suspend() },
    dispose: () => { racers.dispose(); library.suspend(); rigs.dispose(); manager.suspend() },
  })
}
