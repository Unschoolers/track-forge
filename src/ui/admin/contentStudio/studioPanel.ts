import './studioPanel.css'
import { CAR_IDS } from '@/domain/carId'
import { decodeStudioContent, STUDIO_KINDS, STUDIO_RARITIES, type StudioContent, type StudioRecord, type StudioKind, type StudioLightAnchors } from '@/domain/contentStudio/catalog'
import { button, createUiSurface, element } from '@/ui/dom'
import { importStudioArtwork } from './artworkImport'
import { copyBundledVehicleArtwork, createStudioVehiclePreview } from './vehiclePreview'
import { createStudioCollectiblePreview } from './collectiblePreview'
import { createStudioLibrary } from './studioLibrary'
import { studioSections } from './racerLibrary'
import { createRacerClient, responseRecord, saveRecord } from './racerClient'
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
  const kindLabels = ['Vehicle skin', 'Avatar', 'Racer card', 'Reaction', 'Topper']
  Array.from(kind.options).forEach((option, index) => { option.textContent = kindLabels[index] ?? option.value })
  const id = element('input'), label = element('input'), upload = element('input')
  upload.type = 'file'; upload.accept = 'image/png,image/webp'
  const normalize = element('input'); normalize.type = 'checkbox'; const advanced = element('details'); advanced.append(element('summary', '', 'Advanced'))
  const frames = element('input'), fps = element('input'), columns = element('input')
  frames.type = fps.type = columns.type = 'number'; frames.min = fps.min = columns.min = '1'; frames.max = columns.max = '64'; fps.max = '60'
  const coords = Array.from({ length: 8 }, coordinateInput)
  const reactionFields = element('div'); reactionFields.append(field('Frames', frames), field('Columns', columns), field('FPS', fps), element('p', '', 'Frames play row by row; leave columns blank for a horizontal strip.'))
  const lightFields = element('div')
  coords.forEach((input, index) => { lightFields.append(field(`${index < 4 ? 'Headlight' : 'Taillight'} ${Math.floor(index % 4 / 2) + 1} ${index % 2 ? 'Y' : 'X'} (local)`, input)) })
  advanced.append(field('ID (automatic unless edited)', id), reactionFields, lightFields)
  return { kind, rarity, car, id, label, upload, normalize, advanced, frames, fps, columns, coords, reactionFields, lightFields }
}

function previewController(host: HTMLElement, content: () => StudioContent, onLightsChange: (lights: StudioLightAnchors) => void) {
  let node: (HTMLElement & { update?: (value: StudioContent) => void; dispose?: () => void }) | undefined
  let key = ''
  function dispose(): void { node?.dispose?.(); node = undefined; key = ''; host.replaceChildren() }
  function update(): void {
    let draft: StudioContent
    try { draft = content() } catch { return }
    const next = JSON.stringify([draft.kind, draft.car, draft.artwork, draft.artwork.type === 'bundled' ? draft.id : ''])
    if (node && key === next && node.update) { node.update(draft); return }
    dispose()
    node = draft.kind === 'vehicle-skin' ? createStudioVehiclePreview(draft, { onLightsChange }) : createStudioCollectiblePreview(draft)
    key = next; host.replaceChildren(node)
  }
  return { update, dispose }
}

async function publishRecord(request: Request, selected: StudioRecord): Promise<StudioRecord> {
  const record = responseRecord(await request({ action: 'publish', id: selected.content.id, revision: selected.revision }, ROUTE))
  if (record.content.id !== selected.content.id || record.revision !== selected.revision || record.state !== 'published') throw new Error('Published record does not match the selected revision.')
  return record
}
function writeLights(coords: HTMLInputElement[], lights: StudioLightAnchors): void {
  const points = [...lights.headlights, ...lights.taillights]
  coords.forEach((input, index) => { const point = points[Math.floor(index / 2)]; if (point) input.value = String(index % 2 ? point.y : point.x) })
}
function artworkImporter(upload: HTMLInputElement, normalize: HTMLInputElement, callbacks: { start: () => void; success: (artwork: StudioContent['artwork']) => void; fail: (error: unknown) => void; finish: () => void }) {
  let token = 0
  upload.addEventListener('change', () => {
    const file = upload.files?.[0]; if (!file) return
    upload.value = ''; const current = ++token; callbacks.start()
    void importStudioArtwork(file, { normalize: normalize.checked }).then(value => { if (current === token) callbacks.success(value) })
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
type EditorCallbacks = { deleteDraft: () => void; save: () => void; confirm: () => void; duplicate: () => void; keep: () => void; back: () => void; leave: () => void; reset: () => void; selected: () => StudioRecord | undefined }
function buildEditor({ editor, preview, heading, status, confirmation, discard, fields, callbacks }: { editor: HTMLElement; preview: HTMLElement; heading: HTMLElement; status: HTMLElement; confirmation: HTMLElement; discard: HTMLElement; fields: ReturnType<typeof editorFields>; callbacks: EditorCallbacks }) {
  const save = button('Save draft', 'studio-save', callbacks.save, 'tf-menu-action tf-menu-action--primary')
  const confirmText = element('p')
  const publish = button('Publish', 'studio-publish', () => {
    const selected = callbacks.selected(); if (!selected) return
    confirmText.textContent = `Publish ${selected.content.label} (${selected.content.id}), revision ${selected.revision} to the catalog? This does not grant ownership.`
    confirmation.hidden = false
  }, 'tf-menu-action')
  const deleteDraft = button('Delete draft', 'studio-delete', callbacks.deleteDraft, 'tf-menu-action button-danger')
  const keepArtwork = button('Keep previous artwork', 'studio-keep-artwork', callbacks.keep, 'tf-menu-action')
  const duplicate = button('Duplicate as new skin', 'studio-duplicate', callbacks.duplicate, 'tf-menu-action')
  const confirm = button('Confirm catalog publication', 'studio-confirm-publish', callbacks.confirm, 'tf-menu-action tf-menu-action--primary')
  confirmation.append(confirmText, confirm, button('Cancel', 'studio-cancel-publish', () => { confirmation.hidden = true }, 'tf-menu-action'))
  discard.setAttribute('role', 'alert'); discard.append(element('p', '', 'Discard unsaved changes?'), button('Discard changes', 'studio-discard', callbacks.leave, 'tf-menu-action'), button('Keep editing', 'studio-keep-editing', () => { discard.hidden = true }, 'tf-menu-action'))
  const reset = button('Reset to defaults', 'studio-reset-lights', callbacks.reset, 'tf-menu-action'); fields.lightFields.append(reset)
  const controls = element('div', 'studio-editor-actions'); const actionRow = element('div', 'studio-editor-action-row'); actionRow.append(save, publish, deleteDraft); controls.append(status, actionRow)
  const backButton = button('Back to library', 'studio-back', callbacks.back, 'tf-menu-action')
  editor.append(backButton, heading, discard, preview, field('Name', fields.label), field('Base car', fields.car), field('Rarity', fields.rarity), field('Artwork (PNG or WebP)', fields.upload), field('Resize or compress oversized artwork', fields.normalize), duplicate, keepArtwork, fields.advanced, confirmation, controls)
  return { save, publish, confirm, duplicate, keepArtwork, reset, backButton, deleteDraft }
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
function updateEditorActions(options: { fields: ReturnType<typeof editorFields>; controls: ReturnType<typeof buildEditor>; discard: HTMLElement; preview: HTMLElement; content: () => StudioContent; busy: boolean; importing: boolean; uploadError: boolean; artwork: StudioContent['artwork'] | undefined; selected: StudioRecord | undefined; lockedIdentity: boolean }): void {
  const { fields, controls, discard, preview, content, busy, importing, uploadError, artwork, selected, lockedIdentity } = options
  let valid = true
  try { content() } catch { valid = false }
  controls.save.disabled = busy || importing || uploadError || !valid
  controls.keepArtwork.hidden = !uploadError || !artwork; preview.inert = busy
  updateDeleteAction(controls.deleteDraft, selected, busy, importing)
  controls.publish.disabled = busy || importing || !selected || selected.state === 'published'
  controls.publish.textContent = selected?.state === 'published' ? 'Published' : 'Publish'
  for (const control of [fields.label, fields.rarity, fields.normalize, fields.frames, fields.fps, fields.columns, ...fields.coords]) control.disabled = busy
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
function editorOperations(request: Request, content: () => StudioContent, selected: () => StudioRecord | undefined, done: (record: StudioRecord, message: string) => void) {
  return {
    save: async () => { done(await saveRecord(request, content()), 'Draft saved.') },
    publish: async () => { const record = selected(); if (!record) throw new Error('Save a revision first.'); done(await publishRecord(request, record), 'Published to catalog.') },
  }
}
async function deleteStudioDraft(request: Request, record: StudioRecord, leave: () => void): Promise<void> {
  const result = await request({ action: 'delete', id: record.content.id, revision: record.revision }, 'content-studio')
  if (!result || typeof result !== 'object' || !('deleted' in result) || result.deleted !== true) throw new Error('Could not confirm asset deletion.')
  leave()
}
export interface ContentStudioPanelElement extends HTMLElement { refresh(): Promise<void>; resume(): void; suspend(): void; dispose(): void }

function showKindFields(fields: ReturnType<typeof editorFields>): void {
  fields.reactionFields.hidden = fields.kind.value !== 'reaction'
  fields.lightFields.hidden = fields.kind.value !== 'vehicle-skin'
  const car = fields.car.closest('label')
  if (car) car.hidden = fields.kind.value === 'avatar' || fields.kind.value === 'racer-card'
}

export function createContentStudioPanel(request: Request): ContentStudioPanelElement {
  const { root, status, heading, editor, preview, confirmation, discard } = panelSurfaces()
  const f = editorFields()
  const { kind, rarity, car, id, label, upload, normalize, frames, fps, columns, coords } = f
  let artwork: StudioContent['artwork'] | undefined, selected: StudioRecord | undefined
  let dirty = false, manualId = false, lightsOverride = false, lockedIdentity = false, uploadError = false
  let busy = false, importing = false, active = true, disposed = false
  const content = () => draftContent({ coords, id, kind, label, rarity, car, artwork, frames, fps, columns, lightsOverride })
  const assets = createStudioLibrary({ request, onOpen: record => open(record.content, record), onNew: newItem, onImport: value => open(value) })
  const library = studioSections(createRacerClient(request), assets, () => newItem('avatar'))
  function actions(): void {
    updateEditorActions({ fields: f, controls, discard, preview, content, busy, importing, uploadError, artwork, selected, lockedIdentity })
  }
  const defaults = () => resetLights(f)
  const renderer = previewController(preview, content, lights => { if (busy) return; writeLights(coords, lights); lightsOverride = true; changed(false) })
  function changed(redraw = true): void {
    heading.textContent = label.value || 'New item'
    dirty = true; selected = undefined; confirmation.hidden = true
    if (!id.disabled && !manualId) id.value = automaticId(label.value, kind.value, car.value)
    actions(); if (redraw && active) renderer.update()
    if (!uploadError) { try { content(); status.textContent = '' } catch (error) { status.textContent = !label.value.trim() ? 'Add a name.' : !artwork ? 'Choose artwork.' : error instanceof Error ? error.message : 'Invalid draft.' } }
  }
  function showEditor(): void {
    library.suspend(); library.hidden = true; editor.hidden = false; discard.hidden = true
  }
  function populate(value: StudioContent, record?: StudioRecord): void {
    if (disposed) return; importer.cancel(); importing = false; selected = record; dirty = !record; manualId = false; lockedIdentity = !!record
    fillFields(f, heading, value, record); artwork = value.artwork; uploadError = false
    lightsOverride = !!value.lights
    if (value.lights) writeLights(coords, value.lights); else defaults()
    showKindFields(f); confirmation.hidden = true; showEditor(); actions(); if (active) renderer.update()
  }
  function open(value: StudioContent, record?: StudioRecord): void { populate(value, record); status.textContent = record ? record.state === 'published' ? 'Published revision.' : 'Saved draft selected.' : 'Imported into editor.' }
  function newItem(value: StudioKind): void {
    kind.value = value; id.value = label.value = ''; heading.textContent = 'New item'; rarity.value = 'Common'; car.value = CAR_IDS[0] ?? ''
    artwork = undefined; uploadError = false; selected = undefined; dirty = false; manualId = false; lightsOverride = false; lockedIdentity = false
    id.disabled = false; kind.disabled = true; car.disabled = false; upload.value = ''; frames.value = fps.value = columns.value = ''
    defaults(); showKindFields(f); renderer.dispose()
    showEditor(); actions(); status.textContent = 'Name your item and add artwork to start.'
  }
  function leave(): void {
    importer.cancel(); importing = false; renderer.dispose()
    dirty = false; uploadError = false; editor.hidden = true; library.hidden = false; status.textContent = ''; void library.refresh()
  }
  function back(): void { if (dirty || importing) { discard.hidden = false; return } leave() }
  function duplicateItem(): void {
    void perform(async () => {
      const original = content()
      const copied = await copyBundledVehicleArtwork(original)
      artwork = copied; selected = undefined; lockedIdentity = false; manualId = false; lightsOverride = true
      label.value = `${label.value.slice(0, 75).trimEnd()} copy`; heading.textContent = label.value; id.value = automaticId(label.value, kind.value, car.value)
      dirty = true; actions(); if (active) renderer.update(); status.textContent = 'Created a new skin with a copy of the artwork.'
    })
  }
  const perform = createPerformer({ blocked: () => busy || importing, begin: () => { busy = true; status.textContent = 'Working…'; actions() },
    error: error => { if (active) status.textContent = error instanceof Error ? error.message : 'Studio request failed.' },
    end: () => { busy = false; actions(); if (active) renderer.update() } })
  const operations = editorOperations(request, content, () => selected, (record, message) => { populate(record.content, record); status.textContent = message })
  bindEditorInputs(f, { change: () => changed(), id: () => { manualId = id.value !== ''; changed() },
    lights: () => { lightsOverride = true; changed() }, car: () => { lightsOverride = false; defaults(); changed() } })
  const importer = artworkImporter(upload, normalize, {
    start: () => { uploadError = false; selected = undefined; dirty = true; importing = true; status.textContent = 'Loading artwork…'; confirmation.hidden = true; actions() },
    success: value => { artwork = value; changed() },
    fail: error => { uploadError = true; status.textContent = error instanceof Error ? error.message : 'Image failed.' },
    finish: () => { importing = false; actions() },
  })
  const controls = buildEditor({ editor, preview, heading, status, confirmation, discard, fields: f, callbacks: {
    deleteDraft: () => { const record = selected; if (record?.state === 'draft' && window.confirm('Delete this draft asset? This cannot be undone.')) void perform(() => deleteStudioDraft(request, record, leave)) },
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
