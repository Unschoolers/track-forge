import { studioRecovery } from '../studioRecovery'
import { adminDialogs, reviewButton } from '../adminDialog'
import { artIdentity, racerIdentity, racerVersion } from './racerIdentity'
import './racerEditor.css'
import { createPersonalityEditor } from './racerPersonality'
import { STUDIO_RARITIES, type StudioRarity, type StudioSummary } from '@/domain/contentStudio/catalog'
import { cardAsset, decodeRacerDefinition, type RacerDefinition, type RacerRecord, type AssetRef, type RacerAvatar, type RacerCardSource } from '@/domain/contentStudio/racers'
import type { CardScene } from '@/domain/contentStudio/cardScenes'
import { button, createUiSurface, element, labelGroup } from '@/ui/dom'
import { createStudioEditorControls, createStudioPublishConfirmation } from './studioEditorControls'
import { createRacerAvatarEditor } from './racerEditorAvatar'
import { racerPreviewController, uploadRacerCard } from './racerEditorArtwork'
import type { RacerClient } from './racerClient'
import { createRacerSceneEditor, withRacerScene } from './racerEditorScene'

type Options = { client: RacerClient; definition: RacerDefinition; record?: RacerRecord; portrait: string; backLabel?: string; onBack: () => void }

function identityFields(options: Options) {
  const identity = element('div', 'racer-editor__identity')
  const portrait = element('img', 'racer-editor__portrait')
  portrait.src = options.portrait
  portrait.alt = 'Selected racer avatar'
  const name = element('input', 'admin-announcement-input')
  name.value = options.definition.label
  name.maxLength = 80
  name.setAttribute('aria-label', 'Racer name')
  const label = element('label', '', 'Racer name')
  label.append(name)
  identity.append(portrait, label)
  return { identity, name, portrait }
}

function artworkFields() {
  const artwork = element('div', 'racer-editor__artwork')
  const detail = element('p', 'racer-editor__detail')
  const picker = element('select', 'admin-announcement-input')
  picker.setAttribute('aria-label', 'Choose existing racer card')
  picker.hidden = true
  const upload = element('input')
  upload.type = 'file'
  upload.accept = 'image/png,image/webp'
  upload.setAttribute('aria-label', 'Upload card artwork')
  const label = element('label', 'racer-editor__upload tf-menu-action')
  const caption = element('span')
  label.append(caption, upload)
  artwork.append(detail, label, picker)
  return { artwork, detail, caption, upload, picker }
}

function populatePicker(picker: HTMLSelectElement, assets: readonly StudioSummary[]) {
  const placeholder = element('option', '', 'Choose from saved cards')
  placeholder.value = ''
  picker.replaceChildren(placeholder)
  for (const item of assets) {
    const option = element('option', '', `${item.label} · ${item.rarity} · ${artIdentity(item)}`)
    option.value = `${item.id}@${item.revision}`
    picker.append(option)
  }
  picker.hidden = !assets.length
}

function rarityOptions(select: (rarity: StudioRarity) => void) {
  const tabs = labelGroup(element('div', 'racer-editor__tabs'), 'Card rarity')
  const buttons = STUDIO_RARITIES.map(rarity => {
    const tab = button(rarity, `rarity-${rarity.toLowerCase().replaceAll(' ', '-')}`, () => select(rarity), 'tf-menu-action')
    const source = element('small')
    tab.dataset.rarity = rarity
    tab.append(source)
    tabs.append(tab)
    return { tab, source, rarity }
  })
  function render(cards: RacerDefinition['cards'], selected: StudioRarity) {
    for (const { tab, source, rarity } of buttons) {
      tab.setAttribute('aria-pressed', String(selected === rarity))
      const card = cards[rarity]
      source.textContent = card ? ('car' in card ? 'Published art' : 'Saved art') : rarity === 'Common' ? 'Required' : 'Uses Common'
    }
  }
  return { tabs, buttons, render }
}

function artworkDetail(rarity: StudioRarity, artwork: RacerCardSource | undefined): string {
  if (artwork) return `${rarity} card · ${'car' in artwork ? 'Existing game artwork' : artIdentity(artwork)}`
  return rarity === 'Common' ? 'Add Common artwork to publish.' : `${rarity} uses Common artwork until you add a custom card.`
}

function restoredRacer(raw: unknown, revision: string | null, id: string) {
  if (!raw || typeof raw !== 'object' || !('revision' in raw) || !('name' in raw) || !('definition' in raw)) return
  if (typeof raw.name !== 'string' || raw.revision !== revision) return
  const definition = decodeRacerDefinition(raw.definition)
  if (definition.id === id) return { definition, name: raw.name }
}

function replaceAvatar(definition: RacerDefinition, selected: StudioRarity, value?: RacerAvatar) {
  if (selected === 'Common') return value ? { ...definition, avatar: value } : definition
  const avatarVariants = { ...definition.avatarVariants }
  if (value) avatarVariants[selected] = value
  else delete avatarVariants[selected]
  return { ...definition, avatarVariants }
}

type RacerDraftState = {
  definition: RacerDefinition
  saved: string
  record: RacerRecord | undefined
  published: boolean
  selected: StudioRarity
  busy: boolean
  disposed: boolean
  failedUpload: boolean
}

type RacerDraftControls = { name: HTMLInputElement; status: HTMLElement; refresh(): void; isDirty(): boolean }

function racerPersistence(options: Options, state: RacerDraftState, local: ReturnType<typeof studioRecovery>, controls: RacerDraftControls) {
  const { name, status, refresh, isDirty } = controls

  async function persist() {
    if (state.busy || state.failedUpload) return
    state.busy = true
    refresh()
    status.textContent = 'Saving draft…'
    try {
      const result = await options.client.saveRacer({ ...state.definition, label: name.value.trim() })
      state.record = result
      state.definition = result.definition
      name.value = state.definition.label
      state.saved = JSON.stringify(state.definition)
      local.clear()
      state.published = result.state === 'published'
      status.textContent = state.published ? 'Published.' : 'Draft saved.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not save racer.'
    } finally {
      state.busy = false
      if (!state.disposed) refresh()
    }
  }

  async function publish() {
    if (state.record?.state !== 'draft' || state.busy || state.failedUpload || isDirty() || !state.definition.cards.Common) return
    state.busy = true
    refresh()
    status.textContent = 'Publishing…'
    try {
      state.record = await options.client.publishRacer({ id: state.record.definition.id, revision: state.record.revision })
      state.published = true
      status.textContent = 'Published.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not publish racer.'
    } finally {
      state.busy = false
      if (!state.disposed) refresh()
    }
  }

  async function remove() {
    if (state.record?.state !== 'draft' || state.busy || !await adminDialogs.confirm('Delete this draft racer? This cannot be undone.', 'Delete draft')) return
    state.busy = true
    refresh()
    status.textContent = 'Deleting draft…'
    try {
      await options.client.deleteRacer({ id: state.record.definition.id, revision: state.record.revision })
      local.clear()
      if (!state.disposed) options.onBack()
    } catch (error) {
      if (!state.disposed) status.textContent = error instanceof Error ? error.message : 'Could not delete draft.'
    } finally {
      state.busy = false
      if (!state.disposed) refresh()
    }
  }

  return { persist, publish, remove }
}

function createRacerDraft(options: Options, name: HTMLInputElement, status: HTMLElement, refresh: () => void) {
  const local = studioRecovery('racer', options.definition.id)
  const state: RacerDraftState = {
    definition: options.definition,
    saved: JSON.stringify(options.definition),
    record: options.record,
    published: options.record?.state === 'published',
    selected: 'Common',
    busy: false,
    disposed: false,
    failedUpload: false,
  }
  const isDirty = () => state.busy || state.failedUpload || JSON.stringify({ ...state.definition, label: name.value }) !== state.saved
  function capture() {
    if (!local.active() || state.disposed) return
    if (JSON.stringify({ ...state.definition, label: name.value }) === state.saved) local.clear()
    else local.save({ revision: state.record?.revision ?? null, name: name.value, definition: state.definition })
  }
  function restore(raw: unknown) {
    const copy = restoredRacer(raw, state.record?.revision ?? null, state.definition.id)
    if (!copy || state.disposed || isDirty()) return false
    state.definition = copy.definition
    name.value = copy.name
    status.textContent = 'Device draft restored'
    return true
  }
  function setCard(ref?: RacerCardSource) {
    const cards = { ...state.definition.cards }
    if (ref) cards[state.selected] = ref
    else delete cards[state.selected]
    state.definition = { ...state.definition, cards }
    state.failedUpload = false
    capture()
    status.textContent = isDirty() ? 'Unsaved changes' : 'Artwork unchanged.'
  }
  function setAvatar(value?: RacerAvatar) {
    state.definition = replaceAvatar(state.definition, state.selected, value)
    state.failedUpload = false
    capture()
    status.textContent = 'Unsaved changes'
  }
  function setScene(rarity: StudioRarity, scene: CardScene) {
    state.definition = withRacerScene(state.definition, rarity, scene)
    capture()
    status.textContent = 'Unsaved changes'
  }
  return {
    ...racerPersistence(options, state, local, { name, status, refresh, isDirty }),
    get definition() { return state.definition },
    get published() { return state.published },
    get record() { return state.record },
    get busy() { return state.busy },
    get failedUpload() { return state.failedUpload },
    get selected() { return state.selected },
    set selected(value: StudioRarity) { state.selected = value },
    get disposed() { return state.disposed },
    dismiss() {
      state.failedUpload = false
      status.textContent = 'Artwork unchanged.'
      refresh()
    },
    dispose: () => { state.disposed = true },
    beginUpload() {
      state.busy = true
      status.textContent = 'Uploading artwork…'
      refresh()
    },
    uploadFailed(error: unknown) {
      state.failedUpload = true
      status.textContent = error instanceof Error ? error.message : 'Could not upload artwork.'
    },
    endUpload() {
      state.busy = false
      if (!state.disposed) refresh()
    },
    setCard, setAvatar, setScene, isDirty, capture, restore, local,
  }
}

function bindCardPicker(picker: HTMLSelectElement, client: RacerClient, status: HTMLElement,
  draft: ReturnType<typeof createRacerDraft>, setCard: (ref: AssetRef) => void) {
  let assets: readonly StudioSummary[] = []
  picker.addEventListener('change', () => {
    const asset = assets.find(item => `${item.id}@${item.revision}` === picker.value)
    if (asset) setCard({ id: asset.id, revision: asset.revision })
  })
  void client.listAssets('racer-card').then(items => {
    if (draft.disposed) return
    assets = items
    populatePicker(picker, items)
  }).catch(error => {
    if (!draft.disposed) status.textContent = error instanceof Error ? error.message : 'Could not load card assets.'
  })
}

function initialStatus(options: Options): string {
  if (options.record?.state === 'published') return 'Published'
  const common = options.definition.cards.Common
  if (!options.record && common && 'car' in common) return 'Published game artwork. Save a draft to use this racer in a custom Cup.'
  return options.record || Object.keys(options.definition.cards).length ? 'Draft' : 'Unpublished'
}

function bindUpload(upload: HTMLInputElement, draft: ReturnType<typeof createRacerDraft>, importCard: (file: File) => Promise<void>): void {
  upload.addEventListener('change', () => {
    const file = upload.files?.[0]
    upload.value = ''
    if (file && !draft.busy) void importCard(file)
  })
}

function cardImporter(client: RacerClient, name: HTMLInputElement, draft: ReturnType<typeof createRacerDraft>,
  previewController: ReturnType<typeof racerPreviewController>, setCard: (ref: RacerCardSource) => void) {
  return async function importCard(file: File) {
    draft.beginUpload()
    try {
      const result = await uploadRacerCard(client, file, draft.definition.id, name.value, draft.selected)
      if (draft.disposed) return
      previewController.remember(result)
      setCard({ id: result.content.id, revision: result.revision })
    } catch (error) {
      draft.uploadFailed(error)
    } finally {
      draft.endUpload()
    }
  }
}

function racerPublicationControls(draft: ReturnType<typeof createRacerDraft>, name: HTMLInputElement, status: HTMLElement) {
  const version = element('small', 'admin-muted racer-id')
  const confirmation = createStudioPublishConfirmation({
    prefix: 'racer',
    onConfirm: () => {
      confirmation.hide()
      void draft.publish()
    },
  })
  const { root: actions, save, publish, deleteDraft } = createStudioEditorControls({
    prefix: 'racer',
    status,
    onSave: () => { void draft.persist() },
    onPublish: () => {
      const record = draft.record
      if (record) confirmation.show(`${record.definition.label} · ${racerVersion(record)}`, 'This publishes the saved draft.')
    },
    onDelete: () => { void draft.remove() },
  })

  function render(blocked: boolean) {
    const { published, definition, record } = draft
    const dirty = draft.isDirty()
    if (dirty) confirmation.hide()
    version.textContent = record ? racerVersion(record) : racerIdentity(definition)
    deleteDraft.hidden = !record || published
    deleteDraft.disabled = draft.busy
    const publishedVersion = published && !dirty
    publish.textContent = publishedVersion ? 'Published' : 'Publish'
    save.disabled = blocked || !name.value.trim() || publishedVersion
    publish.disabled = save.disabled || !definition.cards.Common || !record || dirty || published
  }

  return { confirmation, version, actions, render }
}

export function createRacerEditor(options: Options): HTMLElement & { dirty(): boolean; dispose(): void; leave(): void } {
  const root = createUiSurface('section', 'racer-editor', 'dense')
  const { identity, name, portrait } = identityFields(options)
  const { artwork, detail, caption, upload, picker } = artworkFields()
  const header = element('div', 'racer-editor__header')
  const status = element('p', 'admin-status', initialStatus(options))
  status.setAttribute('role', 'status')
  const showcase = element('div', 'racer-editor__showcase')
  const preview = element('div', 'racer-editor__preview')
  const previewController = racerPreviewController(preview, options.client)
  const draft = createRacerDraft(options, name, status, renderControls)
  const sceneEditor = createRacerSceneEditor(options.client, draft, preview, render, status)
  const personality = createPersonalityEditor(options.client, options.definition.id)
  const { isDirty } = draft
  const avatarEditor = createRacerAvatarEditor(options.client, draft, portrait, render)
  const rarities = rarityOptions(rarity => { draft.selected = rarity; render() })
  const back = reviewButton(options.backLabel ?? '‹ Racers', 'racer-back', async () => {
    if ((isDirty() || personality.dirty()) && !await adminDialogs.confirm('Discard unsaved changes?', 'Discard changes')) return
    draft.local.clear()
    personality.discard()
    options.onBack()
  }, 'tf-menu-action')
  const remove = button('Remove artwork', 'racer-remove', () => setCard(), 'tf-menu-action')
  const dismiss = button('Keep previous artwork', 'racer-dismiss', draft.dismiss, 'tf-menu-action')
  const publication = racerPublicationControls(draft, name, status)
  const { actions, confirmation, version } = publication

  function setCard(ref?: RacerCardSource) {
    confirmation.hide()
    draft.setCard(ref)
    render()
  }
  function renderControls() {
    const { busy, failedUpload, definition } = draft
    const blocked = busy || failedUpload
    publication.render(blocked)
    name.disabled = upload.disabled = picker.disabled = back.disabled = busy
    avatarEditor.render()
    dismiss.hidden = !failedUpload
    dismiss.disabled = busy
    remove.disabled = blocked
    sceneEditor.button.disabled = blocked || !cardAsset(definition, draft.selected)
    sceneEditor.render(blocked)
    for (const { tab } of rarities.buttons) tab.disabled = blocked
  }
  function render() {
    const { selected, definition } = draft
    const hasArtwork = !!definition.cards[selected]
    rarities.render(definition.cards, selected)
    detail.textContent = artworkDetail(selected, definition.cards[selected])
    caption.textContent = hasArtwork ? 'Replace artwork' : 'Upload artwork'
    remove.hidden = !hasArtwork
    remove.textContent = selected === 'Common' ? 'Remove artwork' : 'Use Common instead'
    picker.value = ''
    renderControls()
    void previewController.show(cardAsset(definition, selected), selected, definition)
  }
  name.addEventListener('input', () => {
    draft.capture()
    confirmation.hide()
    if (!draft.failedUpload) status.textContent = isDirty() ? 'Unsaved changes' : 'No changes'
    renderControls()
  })
  bindCardPicker(picker, options.client, status, draft, setCard)
  bindUpload(upload, draft, cardImporter(options.client, name, draft, previewController, setCard))
  actions.classList.add('racer-editor__actions')
  header.append(back, personality.trigger)
  showcase.append(preview, rarities.tabs)
  artwork.append(sceneEditor.button, sceneEditor.reset, remove, dismiss)
  draft.local.offer(raw => {
    if (!draft.restore(raw)) return false
    render()
    return true
  })
  root.append(header, draft.local.notice, identity, version, personality.root, showcase, avatarEditor.root, artwork, confirmation.root, actions)
  render()
  return Object.assign(root, { dirty: () => isDirty() || personality.dirty(), leave: () => back.click(), dispose: () => { sceneEditor.dispose(); draft.dispose(); previewController.dispose() } })
}
