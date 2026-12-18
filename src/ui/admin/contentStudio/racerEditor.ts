import './racerEditor.css'
import { STUDIO_RARITIES, type StudioRarity } from '@/domain/contentStudio/catalog'
import { cardAsset, type RacerDefinition, type RacerRecord, type AssetRef } from '@/domain/contentStudio/racers'
import { button, createUiSurface, element } from '@/ui/dom'
import { racerPreviewController, uploadRacerCard } from './racerEditorArtwork'
import type { RacerClient } from './racerClient'

type Options = { client: RacerClient; definition: RacerDefinition; record?: RacerRecord; portrait: string; onBack: () => void }
export function createRacerEditor(options: Options): HTMLElement & { dirty(): boolean; dispose(): void } {
  const root = createUiSurface('section', 'racer-editor', 'dense')
  const portrait = element('img', 'racer-editor__portrait'); portrait.src = options.portrait; portrait.alt = 'Selected racer avatar'
  const name = element('input', 'admin-announcement-input'); name.value = options.definition.label; name.maxLength = 80; name.setAttribute('aria-label', 'Racer name')
  const status = element('p', 'admin-status', options.record ? `Status: ${options.record.state}` : 'New draft'); status.setAttribute('role', 'status')
  const preview = element('div', 'racer-editor__preview')
  const tabs = element('div', 'racer-editor__tabs'); tabs.setAttribute('role', 'tablist'); tabs.setAttribute('aria-label', 'Card rarity')
  const detail = element('p', 'racer-editor__detail')
  const picker = element('select', 'admin-announcement-input'); picker.setAttribute('aria-label', 'Choose existing racer card')
  const upload = element('input'); upload.type = 'file'; upload.accept = 'image/png,image/webp'; upload.setAttribute('aria-label', 'Upload card artwork')
  const actions = element('div', 'racer-editor__actions')
  let definition: RacerDefinition = { ...options.definition, cards: { ...options.definition.cards } }
  let saved = JSON.stringify(definition), selected: StudioRarity = 'Common', busy = false, disposed = false
  const previewController = racerPreviewController(preview, options.client)
  let assets: Awaited<ReturnType<RacerClient['listAssets']>> = []
  const isDirty = () => JSON.stringify({ ...definition, label: name.value }) !== saved
  const update = () => { definition = { ...definition, label: name.value }; renderControls() }
  const setCard = (rarity: StudioRarity, ref?: AssetRef) => { const cards = { ...definition.cards }; if (ref) cards[rarity] = ref; else delete cards[rarity]; definition = { ...definition, cards }; render() }
  const back = button('Back', 'racer-back', () => { if (!isDirty() || window.confirm('Discard unsaved changes?')) options.onBack() }, 'tf-menu-action')
  const remove = button('Remove custom artwork', 'racer-remove', () => setCard(selected), 'tf-menu-action')
  const save = button('Save draft', 'racer-save', () => { void persist(false) }, 'tf-menu-action')
  const publish = button('Publish', 'racer-publish', () => { void persist(true) }, 'tf-menu-action tf-menu-action--primary')
  async function persist(publishing: boolean) {
    if (busy) return
    busy = true; renderControls(); status.textContent = publishing ? 'Publishing…' : 'Saving draft…'
    try {
      const result = await options.client.saveRacer({ ...definition, label: name.value.trim() })
      definition = result.definition; name.value = definition.label; saved = JSON.stringify(definition)
      if (publishing) await options.client.publishRacer({ id: definition.id, revision: result.revision })
      if (!disposed) status.textContent = publishing ? 'Published.' : 'Draft saved.'
    } catch (error) { if (!disposed) status.textContent = error instanceof Error ? error.message : 'Could not save racer.' }
    finally { busy = false; if (!disposed) render() }
  }
  function renderControls() {
    name.disabled = upload.disabled = picker.disabled = busy
    remove.disabled = busy || !definition.cards[selected]
    save.disabled = busy || !name.value.trim()
    publish.disabled = busy || !name.value.trim() || !definition.cards.Common
    back.disabled = busy
    for (const tab of tabs.querySelectorAll<HTMLButtonElement>('button')) tab.disabled = busy
  }
  function render() {
    tabs.replaceChildren()
    for (const rarity of STUDIO_RARITIES) {
      const tab = button(rarity, `rarity-${rarity.toLowerCase().replaceAll(' ', '-')}`, () => { selected = rarity; render() }, 'tf-menu-action')
      tab.setAttribute('role', 'tab'); tab.setAttribute('aria-selected', String(selected === rarity)); tab.disabled = busy
      tab.append(element('small', '', definition.cards[rarity] ? 'Custom' : rarity === 'Common' ? 'Required' : 'Common'))
      tabs.append(tab)
    }
    detail.textContent = definition.cards[selected] ? `${selected} artwork` : selected === 'Common' ? 'Common artwork is required to publish.' : `${selected} uses Common artwork until you add a custom card.`
    remove.hidden = !definition.cards[selected]
    picker.value = ''
    renderControls(); void previewController.show(cardAsset(definition, selected), selected)
  }
  name.addEventListener('input', update)
  picker.addEventListener('change', () => { const asset = assets.find(item => `${item.id}@${item.revision}` === picker.value); if (asset) setCard(selected, { id: asset.id, revision: asset.revision }) })
  upload.addEventListener('change', () => {
    const file = upload.files?.[0]; upload.value = ''; if (!file || busy) return
    const rarity = selected; busy = true; renderControls(); status.textContent = 'Uploading artwork…'
    void (async () => {
      try {
        const result = await uploadRacerCard(options.client, file, definition.id, name.value, rarity)
        previewController.remember(result)
        if (!disposed) { setCard(rarity, { id: result.content.id, revision: result.revision }); status.textContent = 'Artwork added. Save the racer to keep this change.' }
      } catch (error) { if (!disposed) status.textContent = error instanceof Error ? error.message : 'Could not upload artwork.' }
      finally { busy = false; if (!disposed) render() }
    })()
  })
  const identity = element('div', 'racer-editor__identity'); const nameLabel = element('label', '', 'Racer name'); nameLabel.append(name); identity.append(portrait, nameLabel)
  const artworkControls = element('div', 'racer-editor__artwork'); const uploadLabel = element('label', '', 'Upload or replace artwork (PNG or WebP)'); uploadLabel.append(upload); const pickerLabel = element('label', '', 'Or choose existing artwork'); pickerLabel.append(picker); artworkControls.append(uploadLabel, pickerLabel, remove)
  actions.append(save, publish); root.append(back, identity, preview, tabs, detail, artworkControls, status, actions)
  void options.client.listAssets('racer-card').then(items => { if (disposed) return; assets = items; picker.replaceChildren(); const placeholder = element('option', '', 'Choose an existing card'); placeholder.value = ''; picker.append(placeholder); for (const item of items) { const option = element('option', '', `${item.label} · ${item.rarity} · ${item.id} · ${item.revision.slice(0, 8)}`); option.value = `${item.id}@${item.revision}`; picker.append(option) } }).catch(error => { if (!disposed) status.textContent = error instanceof Error ? error.message : 'Could not load card assets.' })
  render()
  return Object.assign(root, { dirty: isDirty, dispose: () => { disposed = true; previewController.dispose() } })
}
