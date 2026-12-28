import { artIdentity, racerIdentity, racerVersion } from './racerIdentity'
import './racerEditor.css'
import { createPersonalityEditor } from './racerPersonality'
import { STUDIO_RARITIES, type StudioRarity, type StudioSummary } from '@/domain/contentStudio/catalog'
import { cardAsset, type RacerDefinition, type RacerRecord, type AssetRef, type RacerAvatar, type RacerCardSource } from '@/domain/contentStudio/racers'
import type { CardScene } from '@/domain/contentStudio/cardScenes'
import { button, createUiSurface, element } from '@/ui/dom'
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
  const tabs = element('div', 'racer-editor__tabs')
  tabs.setAttribute('role', 'group')
  tabs.setAttribute('aria-label', 'Card rarity')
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

function createRacerDraft(options: Options, name: HTMLInputElement, status: HTMLElement, refresh: () => void) {
  let definition = options.definition
  let saved = JSON.stringify(definition)
  let record = options.record
  let published = record?.state === 'published'
  let selected: StudioRarity = 'Common'
  let busy = false, disposed = false, failedUpload = false
  const isDirty = () => busy || failedUpload || JSON.stringify({ ...definition, label: name.value }) !== saved
  function setCard(ref?: RacerCardSource) {
    const cards = { ...definition.cards }
    if (ref) cards[selected] = ref
    else delete cards[selected]
    definition = { ...definition, cards }
    failedUpload = false
    status.textContent = isDirty() ? 'Unsaved changes' : 'Artwork unchanged.'
  }
  function setAvatar(value?: RacerAvatar) {
    if (selected === 'Common') { if (value) definition = { ...definition, avatar: value } }
    else { const avatarVariants = { ...definition.avatarVariants }; if (value) avatarVariants[selected] = value; else delete avatarVariants[selected]; definition = { ...definition, avatarVariants } }
    failedUpload = false; status.textContent = 'Unsaved changes'
  }
  function setScene(rarity: StudioRarity, scene: CardScene) {
    definition = withRacerScene(definition, rarity, scene)
    status.textContent = 'Unsaved changes'
  }
  async function persist() {
    if (busy || failedUpload) return
    busy = true
    refresh()
    status.textContent = 'Saving draft…'
    try {
      const result = await options.client.saveRacer({ ...definition, label: name.value.trim() })
      record = result
      definition = result.definition
      name.value = definition.label
      saved = JSON.stringify(definition)
      published = result.state === 'published'
      status.textContent = published ? 'Published.' : 'Draft saved.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not save racer.'
    } finally {
      busy = false
      if (!disposed) refresh()
    }
  }
  return {
    async publish() {
      if (record?.state !== 'draft' || busy || failedUpload || isDirty() || !definition.cards.Common) return
      busy = true; refresh(); status.textContent = 'Publishing…'
      try { record = await options.client.publishRacer({ id: record.definition.id, revision: record.revision }); published = true; status.textContent = 'Published.' }
      catch (error) { status.textContent = error instanceof Error ? error.message : 'Could not publish racer.' }
      finally { busy = false; if (!disposed) refresh() }
    },
    get definition() { return definition },
    get published() { return published },
    get record() { return record },
    get busy() { return busy },
    get failedUpload() { return failedUpload },
    get selected() { return selected },
    set selected(value: StudioRarity) { selected = value },
    get disposed() { return disposed },
    dismiss: () => { failedUpload = false; status.textContent = 'Artwork unchanged.'; refresh() },
    dispose: () => { disposed = true },
    beginUpload: () => { busy = true; status.textContent = 'Uploading artwork…'; refresh() },
    uploadFailed: (error: unknown) => {
      failedUpload = true
      status.textContent = error instanceof Error ? error.message : 'Could not upload artwork.'
    },
    endUpload: () => { busy = false; if (!disposed) refresh() },
    async remove() {
      if (record?.state !== 'draft' || busy || !window.confirm('Delete this draft racer? This cannot be undone.')) return
      busy = true; refresh(); status.textContent = 'Deleting draft…'
      try { await options.client.deleteRacer({ id: record.definition.id, revision: record.revision }); if (!disposed) options.onBack() }
      catch (error) { if (!disposed) status.textContent = error instanceof Error ? error.message : 'Could not delete draft.' }
      finally { busy = false; if (!disposed) refresh() }
    },
    setCard, setAvatar, setScene, persist, isDirty,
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

export function createRacerEditor(options: Options): HTMLElement & { dirty(): boolean; dispose(): void; leave(): void } {
  const root = createUiSurface('section', 'racer-editor', 'dense')
  const { identity, name, portrait } = identityFields(options)
  const { artwork, detail, caption, upload, picker } = artworkFields()
  const header = element('div', 'racer-editor__header'); const status = element('p', 'admin-status', initialStatus(options))
  status.setAttribute('role', 'status')
  const version = element('small', 'admin-muted racer-id')
  const showcase = element('div', 'racer-editor__showcase')
  const preview = element('div', 'racer-editor__preview')
  const previewController = racerPreviewController(preview, options.client)
  const draft = createRacerDraft(options, name, status, renderControls)
  const sceneEditor = createRacerSceneEditor(options.client, draft, preview, render, status)
  const personality = createPersonalityEditor(options.client, options.definition.id)
  const { isDirty } = draft; const avatarEditor = createRacerAvatarEditor(options.client, draft, portrait, render)
  const rarities = rarityOptions(rarity => { draft.selected = rarity; render() })
  const back = button(options.backLabel ?? '‹ Racers', 'racer-back', () => {
    if ((!isDirty() && !personality.dirty()) || window.confirm('Discard unsaved changes?')) options.onBack()
  }, 'tf-menu-action')
  const remove = button('Remove artwork', 'racer-remove', () => setCard(), 'tf-menu-action')
  const dismiss = button('Keep previous artwork', 'racer-dismiss', draft.dismiss, 'tf-menu-action')
  const confirmation = createStudioPublishConfirmation({ prefix: 'racer', onConfirm: () => { confirmation.hide(); void draft.publish() } })
  const { root: actions, save, publish, deleteDraft } = createStudioEditorControls({ prefix: 'racer', status, onSave: () => { void draft.persist() }, onPublish: () => { const record = draft.record; if (record) confirmation.show(`${record.definition.label} · ${racerVersion(record)}`, 'This publishes the saved draft.') }, onDelete: () => { void draft.remove() } })

  function setCard(ref?: RacerCardSource) {
    confirmation.hide(); draft.setCard(ref)
    render()
  }
  function renderPublication(blocked: boolean) {
    const { published, definition, record } = draft
    const dirty = isDirty()
    if (dirty) confirmation.hide()
    version.textContent = record ? racerVersion(record) : racerIdentity(definition)
    deleteDraft.hidden = !record || published
    deleteDraft.disabled = draft.busy
    const publishedVersion = published && !dirty
    publish.textContent = publishedVersion ? 'Published' : 'Publish'
    save.disabled = blocked || !name.value.trim() || publishedVersion
    publish.disabled = save.disabled || !definition.cards.Common || !record || dirty || published
  }
  function renderControls() {
    const { busy, failedUpload, definition } = draft
    const blocked = busy || failedUpload
    renderPublication(blocked)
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
    confirmation.hide()
    if (!draft.failedUpload) status.textContent = isDirty() ? 'Unsaved changes' : 'No changes'
    renderControls()
  })
  bindCardPicker(picker, options.client, status, draft, setCard)
  bindUpload(upload, draft, cardImporter(options.client, name, draft, previewController, setCard))
  actions.classList.add('racer-editor__actions'); header.append(back, personality.trigger)
  showcase.append(preview, rarities.tabs)
  artwork.append(sceneEditor.button, sceneEditor.reset, remove, dismiss)
  root.append(header, identity, version, personality.root, showcase, avatarEditor.root, artwork, confirmation.root, actions); render()
  return Object.assign(root, { dirty: () => isDirty() || personality.dirty(), leave: () => back.click(), dispose: () => { sceneEditor.dispose(); draft.dispose(); previewController.dispose() } })
}
