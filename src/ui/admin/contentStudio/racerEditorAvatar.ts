import { artIdentity } from './racerIdentity'
import { CAR_IDS } from '@/domain/carId'
import { STARTER_AVATARS } from '@/domain/progression/starterAvatars'
import { avatarAsset, type RacerAvatar, type RacerDefinition } from '@/domain/contentStudio/racers'
import type { StudioRarity, StudioSummary } from '@/domain/contentStudio/catalog'
import { button, element } from '@/ui/dom'
import { importStudioArtwork } from './artworkImport'
import { loadRacerPortrait } from './racerEditorArtwork'
import type { RacerClient } from './racerClient'

type Draft = { readonly definition: RacerDefinition; readonly selected: StudioRarity; readonly busy: boolean; readonly failedUpload: boolean; readonly disposed: boolean; beginUpload(): void; uploadFailed(error: unknown): void; endUpload(): void; setAvatar(value?: RacerAvatar): void }
export function createRacerAvatarEditor(client: RacerClient, draft: Draft, portrait: HTMLImageElement, refresh: () => void) {
  const root = element('div', 'racer-editor__avatar-controls')
  const detail = element('p', 'racer-editor__detail')
  const picker = element('select', 'admin-announcement-input'); picker.setAttribute('aria-label', 'Choose existing avatar')
  const input = element('input'); input.type = 'file'; input.accept = 'image/png,image/webp'; input.setAttribute('aria-label', 'Upload avatar artwork')
  const label = element('label', 'racer-editor__upload tf-menu-action', 'Upload avatar'); label.append(input)
  const remove = button('Use Common avatar', 'avatar-reset', () => { draft.setAvatar(); refresh() }, 'tf-menu-action')
  const cache = new Map<string, string>(); let generation = 0, assets: readonly StudioSummary[] = []
  const builtins = new Map<string, RacerAvatar>()
  for (const starter of STARTER_AVATARS) builtins.set(starter.id, { starterId: starter.id })
  for (const car of CAR_IDS) for (const rarity of ['Common', 'Legendary'] as const) builtins.set(`car:${car}:${rarity}`, { car, rarity })
  function populate() {
    const placeholder = element('option', '', 'Choose an avatar'); placeholder.value = ''; picker.replaceChildren(placeholder)
    for (const [key, value] of builtins) { const title = 'starterId' in value ? STARTER_AVATARS.find(item => item.id === value.starterId)?.label : 'car' in value ? `${value.car} · ${value.rarity}` : value.id; const option = element('option', '', `${title} · Existing game artwork`); option.value = key; picker.append(option) }
    for (const item of assets) { const option = element('option', '', `${item.label} · ${item.rarity} · ${item.id} · ${artIdentity(item)}`); option.value = `${item.id}@${item.revision}`; picker.append(option) }
  }
  populate()
  picker.addEventListener('change', () => { const item = assets.find(asset => `${asset.id}@${asset.revision}` === picker.value); const value = builtins.get(picker.value) ?? (item ? { id: item.id, revision: item.revision } : undefined); if (value) { draft.setAvatar(value); refresh() } })
  input.addEventListener('change', () => { const file = input.files?.[0]; input.value = ''; if (file && !draft.busy) void upload(file) })
  async function upload(file: File) {
    const rarity = draft.selected; draft.beginUpload()
    try {
      const artwork = await importStudioArtwork(file, { normalize: true })
      const result = await client.saveAsset({ id: `avatar:${draft.definition.id}-${rarity.toLowerCase().replaceAll(' ', '-')}`, kind: 'avatar', label: draft.definition.label.trim() || 'Racer', rarity, car: 'yellow', artwork })
      if (!draft.disposed) { if (artwork.type === 'upload') cache.set(JSON.stringify({ id: result.content.id, revision: result.revision }), artwork.dataUrl); draft.setAvatar({ id: result.content.id, revision: result.revision }); refresh() }
    } catch (error) { if (!draft.disposed) draft.uploadFailed(error) }
    finally { draft.endUpload() }
  }
  void client.listAssets('avatar').then(items => {
    if (draft.disposed) return
    assets = items; populate()
  }).catch(error => { if (!draft.disposed) detail.textContent = error instanceof Error ? error.message : 'Could not load avatars.' })
  root.append(detail, label, picker, remove)
  return {
    root,
    render() {
      const { selected, definition, busy, failedUpload } = draft
      const source = avatarAsset(definition, selected)
      const inherited = selected !== 'Common' && !definition.avatarVariants?.[selected]
      detail.textContent = inherited ? `${selected} avatar uses Common` : `${selected} avatar · ${'id' in source ? artIdentity(source) : 'Existing game artwork'}`
      remove.hidden = selected === 'Common' || inherited
      input.disabled = picker.disabled = remove.disabled = busy || failedUpload
      picker.value = ''
      const token = ++generation, key = JSON.stringify(source)
      const cached = cache.get(key)
      if (cached) portrait.src = cached
      else void loadRacerPortrait(client, source).then(url => { cache.set(key, url); if (token === generation && !draft.disposed) portrait.src = url }).catch(error => { if (token === generation && !draft.disposed) { portrait.removeAttribute('src'); detail.textContent = error instanceof Error ? error.message : 'Could not load avatar.' } })
    },
  }
}
