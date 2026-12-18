import './studioPanel.css'
import { CAR_IDS } from '@/domain/carId'
import { bundledStudioSkins, decodeStudioContent, decodeStudioRecord, decodeStudioSummary, STUDIO_KINDS, STUDIO_RARITIES, type StudioContent, type StudioRecord, type StudioSummary } from '@/domain/contentStudio/catalog'
import { button, createUiSurface, element } from '@/ui/dom'
import { importStudioArtwork } from './artworkImport'
import { createStudioVehiclePreview } from './vehiclePreview'
import { createStudioCollectiblePreview } from './collectiblePreview'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
const ROUTE = 'content-studio'

function responseRecord(value: unknown): StudioRecord {
  if (!value || typeof value !== 'object' || !('record' in value)) throw new Error('Invalid studio response')
  return decodeStudioRecord(value.record)
}
function responsePage(value: unknown): { items: StudioSummary[]; nextCursor?: string } {
  if (!value || typeof value !== 'object' || !('items' in value) || !Array.isArray(value.items) || value.items.length > 50) throw new Error('Invalid studio list')
  const cursor = 'nextCursor' in value ? value.nextCursor : undefined
  if (cursor !== undefined && (typeof cursor !== 'string' || !cursor || cursor.length > 8192)) throw new Error('Invalid studio cursor')
  return { items: value.items.map(decodeStudioSummary), ...(cursor === undefined ? {} : { nextCursor: cursor }) }
}
function field(label: string, input: HTMLElement): HTMLElement {
  const wrapper = element('label', 'studio-field')
  wrapper.append(element('span', '', label), input)
  return wrapper
}
function select(values: readonly string[]): HTMLSelectElement {
  const node = element('select')
  for (const value of values) { const option = element('option', '', value); option.value = value; node.append(option) }
  return node
}
function draftContent(fields: { coords: HTMLInputElement[]; id: HTMLInputElement; kind: HTMLSelectElement; label: HTMLInputElement; rarity: HTMLSelectElement; car: HTMLSelectElement; artwork: StudioContent['artwork'] | undefined; frames: HTMLInputElement; fps: HTMLInputElement }): StudioContent {
  const { coords, id, kind, label, rarity, car, artwork, frames, fps } = fields
  const values = coords.map(input => input.value)
  const lights = values.every(value => value === '') ? undefined : {
    headlights: [{ x: Number(values[0]), y: Number(values[1]) }, { x: Number(values[2]), y: Number(values[3]) }],
    taillights: [{ x: Number(values[4]), y: Number(values[5]) }, { x: Number(values[6]), y: Number(values[7]) }],
  }
  if (values.some(value => value === '') && lights) throw new Error('Enter all light coordinates.')
  return decodeStudioContent({ id: id.value, kind: kind.value, label: label.value, rarity: rarity.value, car: car.value, artwork,
    ...(lights ? { lights } : {}), ...(kind.value === 'reaction' && frames.value ? { frames: Number(frames.value) } : {}), ...(kind.value === 'reaction' && fps.value ? { fps: Number(fps.value) } : {}) })
}


function automaticId(name: string, kind: string, car: string): string {
  const slug = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
  return slug ? `${kind === 'vehicle-skin' ? car : kind}:${slug}` : ''
}

function coordinateInput(): HTMLInputElement {
  const input = element('input'); input.type = 'number'; input.min = '-128'; input.max = '128'; input.step = '1'
  return input
}

function editorFields() {
  const kind = select(STUDIO_KINDS), rarity = select(STUDIO_RARITIES), car = select(CAR_IDS)
  const id = element('input'), label = element('input'), upload = element('input')
  upload.type = 'file'; upload.accept = 'image/png,image/webp'
  const normalize = element('input'); normalize.type = 'checkbox'; const advanced = element('details'); advanced.append(element('summary', '', 'Advanced'))
  const frames = element('input'), fps = element('input')
  frames.type = fps.type = 'number'; frames.min = fps.min = '1'; frames.max = '64'; fps.max = '60'
  const coords = Array.from({ length: 8 }, coordinateInput)
  const reactionFields = element('div'); reactionFields.append(field('Frames', frames), field('FPS', fps))
  const lightFields = element('div')
  coords.forEach((input, index) => { lightFields.append(field(`${index < 4 ? 'Headlight' : 'Taillight'} ${Math.floor(index % 4 / 2) + 1} ${index % 2 ? 'Y' : 'X'} (local)`, input)) })
  advanced.append(field('ID (automatic unless edited)', id), reactionFields, lightFields)
  return { kind, rarity, car, id, label, upload, normalize, advanced, frames, fps, coords, reactionFields, lightFields }
}

function panelSurfaces() {
  const root = createUiSurface('section', 'admin-case studio-panel')
  const status = element('p', 'admin-status'); status.setAttribute('role', 'status')
  const list = createUiSurface('section', 'studio-list', 'dense')
  const editor = createUiSurface('section', 'studio-editor', 'dense')
  const preview = createUiSurface('div', 'studio-preview', 'artwork')
  const confirmation = createUiSurface('section', 'studio-confirm', 'dense'); confirmation.hidden = true
  const tabs = createUiSurface('nav', 'admin-category')
  return { root, status, list, editor, preview, confirmation, tabs }
}

export interface ContentStudioPanelElement extends HTMLElement { refresh(): Promise<void>; resume(): void; suspend(): void }

export function createContentStudioPanel(request: Request): ContentStudioPanelElement {
  const { root, status, list, editor, preview, confirmation, tabs } = panelSurfaces()
  const { kind, rarity, car, id, label, upload, normalize, advanced, frames, fps, coords, reactionFields, lightFields } = editorFields()
  let lockedId = false
  let manualId = false
  let artwork: StudioContent['artwork'] | undefined
  let selected: StudioRecord | undefined
  let generation = 0
  let busy = false, active = true
  let nextCursor: string | undefined
  const content = () => draftContent({ coords, id, kind, label, rarity, car, artwork, frames, fps })
  function updatePreview(): void {
    preview.replaceChildren()
    try { const draft = content(); preview.append(draft.kind === 'vehicle-skin' ? createStudioVehiclePreview(draft) : createStudioCollectiblePreview(draft)); status.textContent = '' } catch (error) { status.textContent = error instanceof Error ? error.message : 'Invalid draft.' }
  }
  function updateId(): void {
    if (lockedId || manualId) return
    id.value = automaticId(label.value, kind.value, car.value)
  }
  function changed(): void { generation++; selected = undefined; confirmation.hidden = true; updateId(); preview.replaceChildren() }
  function updateKind(): void {
    reactionFields.hidden = kind.value !== 'reaction'; lightFields.hidden = kind.value !== 'vehicle-skin'
    tabs.querySelectorAll('button').forEach(node => { node.setAttribute('aria-pressed', String(node.textContent === kind.value)) })
  }
  function changeKind(): void {
    frames.value = fps.value = ''; coords.forEach(input => { input.value = '' })
    if (artwork?.type === 'bundled') artwork = undefined
    updateKind(); changed(); updatePreview()
  }
  function newItem(): void {
    lockedId = manualId = false; id.disabled = false; id.value = label.value = ''; artwork = undefined; upload.value = ''; frames.value = fps.value = ''
    coords.forEach(input => { input.value = '' }); changed(); updateKind(); status.textContent = 'Name your item and add artwork to start.'
  }
  function populate(value: StudioContent): void {
    generation++
    lockedId = true; manualId = false; id.disabled = true
    kind.value = value.kind; id.value = value.id; label.value = value.label; rarity.value = value.rarity; car.value = value.car; artwork = value.artwork
    frames.value = value.frames?.toString() ?? ''; fps.value = value.fps?.toString() ?? ''
    const points = value.lights ? [...value.lights.headlights, ...value.lights.taillights] : []
    coords.forEach((input, index) => { const point = points[Math.floor(index / 2)]; input.value = point ? String(index % 2 ? point.y : point.x) : '' })
    confirmation.hidden = true; updateKind(); updatePreview()
  }
  async function perform(action: () => Promise<void>): Promise<void> {
    if (busy) return
    busy = true
    try { await action() } catch (error) { if (active) status.textContent = error instanceof Error ? error.message : 'Studio request failed.' } finally { busy = false }
  }
  async function load(cursor?: string): Promise<void> {
    const token = ++generation; status.textContent = 'Loading content…'
    const route = cursor ? `${ROUTE}?cursor=${encodeURIComponent(cursor)}` : ROUTE
    const page = responsePage(await request(undefined, route))
    if (token !== generation) return
    const { items } = page; nextCursor = page.nextCursor; next.disabled = !nextCursor; first.disabled = !cursor
    list.replaceChildren(element('h3', '', 'Saved content'))
    for (const item of items) list.append(button(`${item.label} · ${item.kind} · ${item.state}`, 'studio-read', () => { void perform(async () => {
      const token = ++generation; const record = responseRecord(await request({ action: 'read', id: item.id, revision: item.revision }, ROUTE)); if (token !== generation) return; populate(record.content); selected = record; status.textContent = `Selected ${record.content.label}, revision ${record.revision}.`
    }) }, 'tf-menu-action'))
    status.textContent = items.length ? 'Select a saved revision to edit or publish.' : 'No saved content yet.'
  }
  for (const name of STUDIO_KINDS) tabs.append(button(name, 'studio-kind', () => { if (kind.value !== name) { kind.value = name; changeKind() } }, 'tf-menu-action'))
  const imports = createUiSurface('section', 'studio-imports', 'dense'); imports.append(element('h3', '', 'Import existing skins'))
  for (const skin of bundledStudioSkins()) imports.append(button(`Import ${skin.label} (${skin.id})`, 'studio-import', () => { populate(skin); selected = undefined; status.textContent = 'Imported into editor. Save a draft to continue.' }, 'tf-menu-action'))
  kind.addEventListener('change', changeKind)
  id.addEventListener('input', () => { manualId = id.value !== ''; changed() })
  for (const input of [rarity, car, label, frames, fps, ...coords]) { input.addEventListener('input', changed); input.addEventListener('change', () => { if (!preview.hasChildNodes()) updatePreview() }) }
  upload.addEventListener('change', () => { const file = upload.files?.[0]; if (!file) return; const token = ++generation; void importStudioArtwork(file, { normalize: normalize.checked }).then(value => { if (token !== generation) return; artwork = value; changed(); updatePreview(); status.textContent = 'Artwork loaded.' }).catch(error => { if (token === generation) { artwork = undefined; changed(); status.textContent = error instanceof Error ? error.message : 'Image failed.' } }) })
  const save = button('Save draft', 'studio-save', () => { void perform(async () => { const token = ++generation; const record = responseRecord(await request({ action: 'save', content: content() }, ROUTE)); if (token !== generation) return; populate(record.content); selected = record; await load(); status.textContent = `Draft saved: revision ${record.revision}.` }) }, 'tf-menu-action tf-menu-action--primary')
  const confirmText = element('p')
  const publish = button('Publish revision to catalog', 'studio-publish', () => { if (!selected) { status.textContent = 'Save or select a revision first.'; return } confirmText.textContent = `Publish ${selected.content.id}, revision ${selected.revision} to the catalog? This does not grant ownership.`; confirmation.hidden = false }, 'tf-menu-action')
  const confirm = button('Confirm catalog publication', 'studio-confirm-publish', () => { void perform(async () => { if (!selected) throw new Error('Select a revision first.'); const token = ++generation; const record = responseRecord(await request({ action: 'publish', id: selected.content.id, revision: selected.revision }, ROUTE)); if (token !== generation) return; populate(record.content); selected = record; await load(); status.textContent = `Published ${record.content.label}, revision ${record.revision}.` }) }, 'tf-menu-action tf-menu-action--primary')
  confirmation.append(confirmText, confirm, button('Cancel', 'studio-cancel-publish', () => { confirmation.hidden = true }, 'tf-menu-action'))
  editor.append(element('h3', '', 'Editor'), button('New item', 'studio-new', newItem, 'tf-menu-action'), field('Kind', kind), field('Name', label), field('Base car', car), field('Rarity', rarity), field('Artwork (PNG or WebP)', upload), field('Resize or compress oversized artwork', normalize), advanced, preview, save, publish, confirmation)
  const first = button('First page', 'studio-first', () => { void perform(() => load()) }, 'tf-menu-action'); first.disabled = true
  const next = button('Next page', 'studio-next', () => { if (nextCursor) void perform(() => load(nextCursor)) }, 'tf-menu-action'); next.disabled = true
  root.append(element('h2', '', 'Content Studio'), status, tabs, imports, list, first, next, button('Refresh list', 'studio-refresh', () => { void perform(() => load()) }, 'tf-menu-action'), editor)
  const panel = Object.assign(root, { refresh: () => perform(load), resume: () => { active = true; updatePreview() }, suspend: () => { active = false; generation++; preview.replaceChildren() } })
  newItem()
  void panel.refresh()
  return panel
}
