import { adminDialogs } from '../adminDialog'
import { createStudioEditorControls, createStudioPublishConfirmation } from './studioEditorControls'
import './studioPanel.css'
import { CAR_IDS } from '@/domain/carId'
import { decodeStudioContent, STUDIO_KINDS, STUDIO_RARITIES, type StudioContent, type StudioRecord, type StudioKind, type StudioLightAnchors } from '@/domain/contentStudio/catalog'
import { button, createUiSurface, element } from '@/ui/dom'
import { importStudioArtwork } from './artworkImport'
import { copyBundledReactionArtwork } from './studioBundledReaction'
import { copyBundledTopperArtwork } from './studioBundledTopper'
import { DEFAULT_PLAYER_IDENTITY, type TopperColor } from '@/application/multiplayer/playerIdentity'
import { copyBundledVehicleArtwork, createStudioVehiclePreview } from './vehiclePreview'
import { createStudioCollectiblePreview } from './collectiblePreview'
import { createStudioLibrary } from './studioLibrary'
import { studioSections } from './racerLibrary'
import { confirmDeleted, createRacerClient, responseRecord, saveRecord, verifyPublished } from './racerClient'
import { resolveVehicleLightAnchors } from '@/presentation/vehicleArtwork'
import { VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'

type Request = (body?: Record<string, unknown>, route?: string) => Promise<unknown>
const ROUTE = 'content-studio'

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
function draftContent(fields: { coords: HTMLInputElement[]; id: HTMLInputElement; kind: HTMLSelectElement; label: HTMLInputElement; rarity: HTMLSelectElement; car: HTMLSelectElement; artwork: StudioContent['artwork'] | undefined; frames: HTMLInputElement; fps: HTMLInputElement; columns: HTMLInputElement; lightsOverride: boolean }): StudioContent {
  const { coords, id, kind, label, rarity, car, artwork, frames, fps, columns, lightsOverride } = fields
  const values = coords.map(input => input.value)
  const lights = kind.value !== 'vehicle-skin' || !lightsOverride || values.every(value => value === '') ? undefined : {
    headlights: [{ x: Number(values[0]), y: Number(values[1]) }, { x: Number(values[2]), y: Number(values[3]) }],
    taillights: [{ x: Number(values[4]), y: Number(values[5]) }, { x: Number(values[6]), y: Number(values[7]) }],
  }
  if (values.some(value => value === '') && lights) throw new Error('Enter all light coordinates.')
  return decodeStudioContent({ id: id.value, kind: kind.value, label: label.value, rarity: rarity.value, car: car.value, artwork,
    ...(lights ? { lights } : {}), ...(kind.value === 'reaction' && frames.value ? { frames: Number(frames.value) } : {}), ...(kind.value === 'reaction' && fps.value ? { fps: Number(fps.value) } : {}), ...(kind.value === 'reaction' && columns.value ? { columns: Number(columns.value) } : {}) })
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
  const normalize = element('input'); normalize.type = 'checkbox'; normalize.checked = true; const advanced = element('details'); advanced.append(element('summary', '', 'Advanced'))
  const frames = element('input'), fps = element('input'), columns = element('input')
  frames.type = fps.type = columns.type = 'number'; frames.min = fps.min = columns.min = '1'; frames.max = columns.max = '64'; fps.max = '60'
  const coords = Array.from({ length: 8 }, coordinateInput)
  const reactionFields = element('div', 'studio-reaction-fields'); reactionFields.append(field('Frames', frames), field('Columns', columns), field('FPS', fps), element('p', '', 'Frames play row by row; leave columns blank for a horizontal strip.'))
  const lightFields = element('div')
  coords.forEach((input, index) => { lightFields.append(field(`${index < 4 ? 'Headlight' : 'Taillight'} ${Math.floor(index % 4 / 2) + 1} ${index % 2 ? 'Y' : 'X'} (local)`, input)) })
  advanced.append(field('ID (automatic unless edited)', id), field('Automatically resize oversized artwork', normalize), lightFields)
  return { kind, rarity, car, id, label, upload, normalize, advanced, frames, fps, columns, coords, reactionFields, lightFields }
}

function previewController(host: HTMLElement, content: () => StudioContent, onLightsChange: (lights: StudioLightAnchors) => void, color: { current: () => TopperColor; change: (color: TopperColor) => void }) {
  let node: (HTMLElement & { update?: (value: StudioContent) => void; dispose?: () => void }) | undefined
  let key = ''
  function dispose(): void { node?.dispose?.(); node = undefined; key = ''; host.replaceChildren() }
  function update(): void {
    let draft: StudioContent
    try { draft = content() } catch { return }
    const next = JSON.stringify([draft.kind, draft.car, draft.artwork, draft.artwork.type === 'bundled' ? draft.id : ''])
    if (node && key === next && node.update) { node.update(draft); return }
    dispose()
    node = draft.kind === 'vehicle-skin' ? createStudioVehiclePreview(draft, { onLightsChange }) : createStudioCollectiblePreview(draft, { topperColor: color.current(), onTopperColor: color.change })
    key = next; host.replaceChildren(node)
  }
  return { update, dispose }
}

async function publishRecord(request: Request, selected: StudioRecord): Promise<StudioRecord> {
  const record = responseRecord(await request({ action: 'publish', id: selected.content.id, revision: selected.revision }, ROUTE))
  verifyPublished({ id: record.content.id, revision: record.revision, state: record.state }, { id: selected.content.id, revision: selected.revision }, 'Published record does not match the selected revision.')
  return record
}
function writeLights(coords: HTMLInputElement[], lights: StudioLightAnchors): void {
  const points = [...lights.headlights, ...lights.taillights]
  coords.forEach((input, index) => { const point = points[Math.floor(index / 2)]; if (point) input.value = String(index % 2 ? point.y : point.x) })
}
function artworkImporter(kind: HTMLSelectElement, upload: HTMLInputElement, normalize: HTMLInputElement, callbacks: { start: () => void; success: (artwork: StudioContent['artwork']) => void; fail: (error: unknown) => void; finish: () => void }) {
  let token = 0
  upload.addEventListener('change', () => {
    const file = upload.files?.[0]; if (!file) return
    upload.value = ''; const current = ++token; callbacks.start()
    void importStudioArtwork(file, { normalize: normalize.checked, vehicle: kind.value === 'vehicle-skin' }).then(value => { if (current === token) callbacks.success(value) })
      .catch(error => { if (current === token) callbacks.fail(error) })
      .finally(() => { if (current === token) callbacks.finish() })
  })
  return { cancel: () => { token++ } }
}
function bindEditorInputs(fields: ReturnType<typeof editorFields>, callbacks: { change: () => void; id: () => void; lights: () => void; car: () => void }): void {
  fields.id.addEventListener('input', callbacks.id)
  for (const input of [fields.rarity, fields.label, fields.frames, fields.fps, fields.columns]) input.addEventListener('input', callbacks.change)
  for (const input of fields.coords) input.addEventListener('input', callbacks.lights)
  fields.car.addEventListener('change', callbacks.car)
}
function publicationDetail(content: StudioContent): string {
  if (content.kind === 'card-background')
    return 'Published images are public. Choose them for Cup and Season Pass cards or the startup promotion. Existing cards keep their saved background.'
  if (content.kind === 'vehicle-skin' && !(content.id in VEHICLE_SKINS))
    return 'Publishing makes this revision selectable in Cup Studio for its base car. Players earn the skin through Cup placement.'
  if (content.kind === 'reaction' || content.kind === 'topper')
    return 'This publishes to the owner catalog only. It does not make the item available to players or grant ownership.'
  return 'This publishes to the owner catalog and does not grant ownership or change existing availability.'
}
type EditorCallbacks = { deleteDraft: () => void; save: () => void; confirm: () => void; duplicate: () => void; keep: () => void; back: () => void; leave: () => void; reset: () => void; selected: () => StudioRecord | undefined }
function buildEditor({ editor, preview, heading, status, confirmation, discard, fields, callbacks }: { editor: HTMLElement; preview: HTMLElement; heading: HTMLElement; status: HTMLElement; confirmation: HTMLElement; discard: HTMLElement; fields: ReturnType<typeof editorFields>; callbacks: EditorCallbacks }) {
  const publication = createStudioPublishConfirmation({ onConfirm: callbacks.confirm, onCancel: () => { confirmation.hidden = true } })
  confirmation.append(publication.root)
  const controls = createStudioEditorControls({ status, onSave: callbacks.save, onDelete: callbacks.deleteDraft, onPublish: () => {
    const selected = callbacks.selected(); if (!selected) return
    publication.show(`${selected.content.label} (${selected.content.id}), revision ${selected.revision.slice(0, 12)}`, publicationDetail(selected.content))
    confirmation.hidden = false
  } })
  const { save, publish, deleteDraft } = controls
  const { confirm } = publication
  const keepArtwork = button('Keep previous artwork', 'studio-keep-artwork', callbacks.keep, 'tf-menu-action')
  const duplicate = button('Duplicate as new skin', 'studio-duplicate', callbacks.duplicate, 'tf-menu-action')
  discard.setAttribute('role', 'alert'); discard.append(element('p', '', 'Discard unsaved changes?'), button('Discard changes', 'studio-discard', callbacks.leave, 'tf-menu-action'), button('Keep editing', 'studio-keep-editing', () => { discard.hidden = true }, 'tf-menu-action'))
  const reset = button('Reset to defaults', 'studio-reset-lights', callbacks.reset, 'tf-menu-action'); fields.lightFields.append(reset)
  const backButton = button('Back to library', 'studio-back', callbacks.back, 'tf-menu-action')
  const guide = element('p', 'studio-editor-guide')
  editor.append(backButton, heading, guide, discard, preview, field('Name', fields.label), field('Base car', fields.car), field('Rarity', fields.rarity), field('Artwork (PNG or WebP)', fields.upload), fields.reactionFields, duplicate, keepArtwork, fields.advanced, confirmation, controls.root)
  return { save, publish, confirm, duplicate, keepArtwork, reset, backButton, deleteDraft, guide }
}

function panelSurfaces() {
  const root = createUiSurface('section', 'admin-case studio-panel')
  const status = element('p', 'admin-status'); status.setAttribute('role', 'status')
  const heading = element('h3', 'studio-editor-title', 'New item')
  const editor = createUiSurface('section', 'studio-editor', 'dense'); editor.hidden = true
  const preview = createUiSurface('div', 'studio-preview', 'artwork')
  const confirmation = createUiSurface('section', 'studio-confirm', 'dense'); confirmation.hidden = true
  const discard = createUiSurface('section', 'studio-confirm', 'dense'); discard.hidden = true
  return { root, status, heading, editor, preview, confirmation, discard }
}
function createPerformer(options: { blocked: () => boolean; begin: () => void; end: () => void; error: (error: unknown) => void }) {
  return async (action: () => Promise<void>): Promise<void> => {
    if (options.blocked()) return
    options.begin()
    try { await action() } catch (error) { options.error(error) } finally { options.end() }
  }
}
function updateDeleteAction(control: HTMLButtonElement, selected: StudioRecord | undefined, busy: boolean, importing: boolean): void {
  control.hidden = selected?.state !== 'draft'; control.disabled = busy || importing
}
function updatePublicationActions(controls: ReturnType<typeof buildEditor>, selected: StudioRecord | undefined, blocked: boolean, valid: boolean): void {
  controls.save.disabled = blocked || !valid || selected?.state === 'published'
  controls.publish.disabled = blocked || !selected || selected.state === 'published'
  controls.publish.textContent = selected?.state === 'published' ? 'Published' : 'Publish'
}
function editorGuide(kind: string, stockCosmetic: boolean): string {
  if (stockCosmetic) return 'Published · Original game artwork'
  if (kind === 'vehicle-skin') return 'Use magenta (#FF00FF) for paintable bodywork. The mask is saved with the skin.'
  if (kind === 'card-background') return 'Use portrait artwork without a driver for cards, or a 16:9 image for the startup promotion. Preview the startup crop in Season Studio.'
  return 'Add a name and artwork, then review the preview before saving.'
}
function showStockCosmeticControls(fields: ReturnType<typeof editorFields>, controls: ReturnType<typeof buildEditor>, stockCosmetic: boolean): void {
  controls.save.hidden = controls.publish.hidden = stockCosmetic
  controls.guide.textContent = editorGuide(fields.kind.value, stockCosmetic)
  for (const field of [fields.label, fields.upload]) { const wrapper = field.closest('label'); if (wrapper) wrapper.hidden = stockCosmetic }
  const rarity = fields.rarity.closest('label')
  if (rarity) rarity.hidden = stockCosmetic || fields.kind.value === 'card-background'
  fields.advanced.hidden = stockCosmetic
  controls.duplicate.textContent = fields.kind.value === 'vehicle-skin' ? 'Duplicate as new skin' : 'Duplicate as new draft'
}
function updateEditorActions(options: { fields: ReturnType<typeof editorFields>; controls: ReturnType<typeof buildEditor>; discard: HTMLElement; preview: HTMLElement; content: () => StudioContent; busy: boolean; importing: boolean; uploadError: boolean; artwork: StudioContent['artwork'] | undefined; selected: StudioRecord | undefined; lockedIdentity: boolean }): void {
  const { fields, controls, discard, preview, content, busy, importing, uploadError, artwork, selected, lockedIdentity } = options
  let valid = true
  try { content() } catch { valid = false }
  const stockCosmetic = artwork?.type === 'bundled' && (fields.kind.value === 'reaction' || fields.kind.value === 'topper')
  updatePublicationActions(controls, selected, busy || importing || stockCosmetic, valid && !uploadError)
  showStockCosmeticControls(fields, controls, stockCosmetic)
  controls.keepArtwork.hidden = !uploadError || !artwork; preview.inert = busy
  updateDeleteAction(controls.deleteDraft, selected, busy, importing)
  for (const control of [fields.label, fields.rarity, fields.normalize, fields.frames, fields.fps, fields.columns, ...fields.coords]) control.disabled = busy || stockCosmetic
  fields.id.disabled = fields.car.disabled = busy || lockedIdentity || artwork?.type === 'bundled'
  fields.upload.disabled = busy || artwork?.type === 'bundled'
  for (const control of [controls.backButton, controls.duplicate, controls.confirm, controls.reset, controls.keepArtwork]) control.disabled = busy
  discard.querySelectorAll('button').forEach(control => { control.disabled = busy })
  controls.duplicate.hidden = artwork?.type !== 'bundled'
}
function resetLights(fields: ReturnType<typeof editorFields>): void {
  const skin = fields.id.value in VEHICLE_SKINS ? fields.id.value as VehicleSkinId : undefined
  writeLights(fields.coords, resolveVehicleLightAnchors(fields.car.value as StudioContent['car'], skin))
}
function fillFields(fields: ReturnType<typeof editorFields>, heading: HTMLElement, value: StudioContent, record?: StudioRecord): void {
  fields.kind.value = value.kind; fields.id.value = value.id; fields.label.value = value.label; heading.textContent = value.label; fields.rarity.value = value.rarity; fields.car.value = value.car
  fields.id.disabled = !!record || value.artwork.type === 'bundled'; fields.kind.disabled = true; fields.car.disabled = fields.id.disabled
  fields.frames.value = value.frames?.toString() ?? ''; fields.fps.value = value.fps?.toString() ?? ''; fields.columns.value = value.columns?.toString() ?? ''; fields.upload.value = ''
}
function copyLabel(content: StudioContent, color: TopperColor): string {
  const suffix = content.kind === 'topper' ? ` ${color} copy` : ' copy'
  return content.label.slice(0, 80 - suffix.length).trimEnd() + suffix
}
function copyBundledArtwork(content: StudioContent, color: TopperColor): Promise<StudioContent['artwork']> {
  if (content.kind === 'reaction') return copyBundledReactionArtwork(content.id)
  if (content.kind === 'topper') return copyBundledTopperArtwork(content.id, color)
  return copyBundledVehicleArtwork(content)
}
function editorOperations(request: Request, content: () => StudioContent, selected: () => StudioRecord | undefined, done: (record: StudioRecord, message: string) => void) {
  return {
    save: async () => { const record = await saveRecord(request, content()); done(record, record.state === 'published' ? 'Published revision.' : 'Draft saved.') },
    publish: async () => { const record = selected(); if (!record) throw new Error('Save a revision first.'); done(await publishRecord(request, record), `Published. ${publicationDetail(record.content)}`) },
  }
}
async function deleteStudioDraft(request: Request, record: StudioRecord, leave: () => void): Promise<void> {
  const result = await request({ action: 'delete', id: record.content.id, revision: record.revision }, 'content-studio')
  confirmDeleted(result, 'asset')
  leave()
}
function confirmDraftDelete(kind: StudioKind): Promise<boolean> {
  return adminDialogs.confirm(kind === 'card-background' ? 'Hide this background draft from the library?'
    : 'Hide this draft revision from the catalog? Linked racers retain its artwork.', 'Hide draft')
}
export interface ContentStudioPanelElement extends HTMLElement { refresh(): Promise<void>; resume(): void; suspend(): void; dispose(): void }

const newTitles: Record<StudioKind, string> = {
  'vehicle-skin': 'New car skin', avatar: 'New racer avatar', 'racer-card': 'New racer card',
  reaction: 'New reaction', topper: 'New topper', 'card-background': 'New card background',
}

function showKindFields(fields: ReturnType<typeof editorFields>): void {
  fields.reactionFields.hidden = fields.kind.value !== 'reaction'
  fields.lightFields.hidden = fields.kind.value !== 'vehicle-skin'
  const car = fields.car.closest('label')
  if (car) car.hidden = fields.kind.value !== 'vehicle-skin'
}

function draftStatus(name: string, artwork: StudioContent['artwork'] | undefined, content: () => StudioContent): string {
  if (!name.trim()) return 'Add a name.'
  if (!artwork) return 'Choose artwork.'
  try {
    content()
    return 'Unsaved changes'
  } catch (error) {
    return error instanceof Error ? error.message : 'Invalid draft.'
  }
}

function showAssetEditor(editor: HTMLElement, library: ReturnType<typeof studioSections>, discard: HTMLElement): void {
  const opening = editor.hidden
  library.suspend(); library.hidden = true; editor.hidden = false; discard.hidden = true
  if (opening) editor.closest('.tf-menu-content')?.scrollTo?.(0, 0)
}

export function createContentStudioPanel(request: Request): ContentStudioPanelElement {
  const { root, status, heading, editor, preview, confirmation, discard } = panelSurfaces()
  const f = editorFields()
  const { kind, rarity, car, id, label, upload, normalize, frames, fps, columns, coords } = f
  let artwork: StudioContent['artwork'] | undefined, selected: StudioRecord | undefined
  let dirty = false, manualId = false, lightsOverride = false, lockedIdentity = false, uploadError = false
  let busy = false, importing = false, active = true, disposed = false
  let topperColor = DEFAULT_PLAYER_IDENTITY.color
  const content = () => draftContent({ coords, id, kind, label, rarity, car, artwork, frames, fps, columns, lightsOverride })
  const assets = createStudioLibrary({ request, onOpen: record => open(record.content, record), onNew: newItem, onImport: value => open(value) })
  const library = studioSections(createRacerClient(request), assets, () => newItem('avatar'))
  function actions(): void {
    updateEditorActions({ fields: f, controls, discard, preview, content, busy, importing, uploadError, artwork, selected, lockedIdentity })
  }
  const defaults = () => resetLights(f)
  const renderer = previewController(preview, content, lights => { if (busy) return; writeLights(coords, lights); lightsOverride = true; changed(false) }, { current: () => topperColor, change: color => { topperColor = color } })
  function changed(redraw = true): void {
    heading.textContent = label.value || newTitles[kind.value as StudioKind]
    dirty = true; selected = undefined; confirmation.hidden = true
    if (!id.disabled && !manualId) id.value = automaticId(label.value, kind.value, car.value)
    actions(); if (redraw && active) renderer.update()
    if (!uploadError) status.textContent = draftStatus(label.value, artwork, content)
  }
  const showEditor = () => showAssetEditor(editor, library, discard)
  function populate(value: StudioContent, record?: StudioRecord): void {
    if (disposed) return; importer.cancel(); importing = false; selected = record; dirty = !record && !(value.artwork.type === 'bundled' && value.kind !== 'vehicle-skin'); manualId = false; lockedIdentity = !!record
    fillFields(f, heading, value, record); topperColor = DEFAULT_PLAYER_IDENTITY.color; artwork = value.artwork; uploadError = false
    lightsOverride = !!value.lights
    if (value.lights) writeLights(coords, value.lights); else defaults()
    showKindFields(f); confirmation.hidden = true; showEditor(); actions(); if (active) renderer.update()
  }
  function open(value: StudioContent, record?: StudioRecord): void { populate(value, record); status.textContent = record ? record.state === 'published' ? `Published revision. ${publicationDetail(record.content)}` : 'Draft' : value.kind === 'vehicle-skin' ? 'Published game artwork. Save a draft to make a catalog revision.' : 'Published game artwork. Duplicate to create an editable draft without changing the original.' }
  function newItem(value: StudioKind): void {
    kind.value = value; id.value = label.value = ''; heading.textContent = newTitles[value]; rarity.value = 'Common'; car.value = CAR_IDS[0] ?? ''
    artwork = undefined; uploadError = false; selected = undefined; dirty = false; manualId = false; lightsOverride = false; lockedIdentity = false
    id.disabled = false; kind.disabled = true; car.disabled = false; upload.value = ''; normalize.checked = true; frames.value = fps.value = columns.value = ''
    defaults(); showKindFields(f); renderer.dispose()
    showEditor(); actions(); status.textContent = 'Unpublished · Add a name and import PNG or WebP artwork.'
  }
  function leave(): void {
    importer.cancel(); importing = false; renderer.dispose()
    dirty = false; uploadError = false; editor.hidden = true; library.hidden = false; status.textContent = ''; void library.refresh()
  }
  function back(): void { if (dirty || importing) { discard.hidden = false; return } leave() }
  function duplicateItem(): void {
    void perform(async () => {
      const original = content()
      const copied = await copyBundledArtwork(original, topperColor)
      artwork = copied; selected = undefined; lockedIdentity = false; manualId = false; lightsOverride = original.kind === 'vehicle-skin'
      label.value = copyLabel(original, topperColor); heading.textContent = label.value; id.value = automaticId(label.value, kind.value, car.value)
      dirty = true; actions(); if (active) renderer.update(); status.textContent = 'Created an editable copy. The original game artwork is unchanged.'
    })
  }
  const perform = createPerformer({ blocked: () => busy || importing, begin: () => { busy = true; status.textContent = 'Working…'; actions() },
    error: error => { if (active) status.textContent = error instanceof Error ? error.message : 'Studio request failed.' },
    end: () => { busy = false; actions(); if (active) renderer.update() } })
  const operations = editorOperations(request, content, () => selected, (record, message) => { populate(record.content, record); status.textContent = message })
  bindEditorInputs(f, { change: () => changed(), id: () => { manualId = id.value !== ''; changed() },
    lights: () => { lightsOverride = true; changed() }, car: () => { lightsOverride = false; defaults(); changed() } })
  const importer = artworkImporter(kind, upload, normalize, {
    start: () => { uploadError = false; selected = undefined; dirty = true; importing = true; status.textContent = 'Loading artwork…'; confirmation.hidden = true; actions() },
    success: value => { artwork = value; changed() },
    fail: error => { uploadError = true; status.textContent = error instanceof Error ? error.message : 'Image failed.' },
    finish: () => { importing = false; actions() },
  })
  const controls = buildEditor({ editor, preview, heading, status, confirmation, discard, fields: f, callbacks: {
    deleteDraft: async () => { const record = selected; if (record?.state === 'draft' && await confirmDraftDelete(record.content.kind)) void perform(() => deleteStudioDraft(request, record, leave)) },
    save: () => { void perform(operations.save) }, confirm: () => { void perform(operations.publish) }, duplicate: duplicateItem,
    keep: () => { uploadError = false; status.textContent = ''; actions() }, back, leave,
    reset: () => { lightsOverride = false; defaults(); changed() }, selected: () => selected,
  } })
  root.append(library, editor)
  const beforeUnload = (event: BeforeUnloadEvent) => { if (dirty || importing || library.dirty()) { event.preventDefault(); event.returnValue = '' } }
  window.addEventListener('beforeunload', beforeUnload)
  const panel = Object.assign(root, { refresh: () => library.refresh(), resume: () => { window.removeEventListener('beforeunload', beforeUnload); window.addEventListener('beforeunload', beforeUnload); active = true; if (!editor.hidden) renderer.update(); else { void library.refresh() } }, suspend: () => { active = false; library.suspend(); renderer.dispose() }, dispose: () => { window.removeEventListener('beforeunload', beforeUnload); disposed = true; active = false; importer.cancel(); library.dispose(); renderer.dispose() } })
  void panel.refresh()
  return panel
}
