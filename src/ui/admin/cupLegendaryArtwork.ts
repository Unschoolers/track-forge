import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { cardAsset, type AssetRef, type RacerCardSource, type RacerRecord, type RacerRef } from '@/domain/contentStudio/racers'
import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { cupDisplayTitle } from '@/domain/race/weeklyCupConfiguration'
import { racerArtwork } from '@/presentation/racerArtwork'
import { button, createUiSurface, element } from '@/ui/dom'
import type { RacerClient } from './contentStudio/racerClient'
import './cupLegendaryArtwork.css'

export type CupArtworkClient = Pick<RacerClient, 'listAssets' | 'listRacers' | 'readRacer' | 'readAsset'>
type ArtworkChoice = { item: StudioSummary; sourceRacerRevision?: string }
const editLabel = 'Replace Legendary art'
const revisionLength = 8

function artworkComparison(label: string, placeholder: string) {
  const figure = element('figure', 'admin-legendary-preview')
  const viewport = createUiSurface('div', 'admin-legendary-preview-viewport', 'artwork')
  viewport.textContent = placeholder
  const caption = element('figcaption', 'admin-muted')
  figure.append(element('strong', '', label), viewport, caption)
  function show(src: string, name: string, revision?: string) {
    const image = element('img')
    image.alt = name
    image.decoding = 'async'
    image.src = src
    viewport.replaceChildren(image)
    caption.textContent = revision ? `${name} · ${revision.slice(0, revisionLength)}` : name
  }
  function clear(message: string) {
    viewport.textContent = message
    caption.textContent = ''
  }
  return { figure, show, clear }
}

const artworkKey = (item: AssetRef) => `${item.id}@${item.revision}`

function artworkOption({ item }: ArtworkChoice): HTMLOptionElement {
  const option = element('option', '', `${item.label} · ${item.revision.slice(0, revisionLength)}`)
  option.value = artworkKey(item)
  return option
}

function linkedArtwork(racers: readonly RacerRecord[], racerId: string): Map<string, string> {
  const linked = new Map<string, string>()
  for (const racer of racers) {
    if (racer.definition.id !== racerId) continue
    const source = racer.definition.cards.Legendary
    if (source && 'id' in source) linked.set(artworkKey(source), racer.revision)
  }
  return linked
}

function artworkChoices(items: readonly StudioSummary[], racers: readonly RacerRecord[], current: RacerRecord, currentArt: RacerCardSource) {
  const { id, cards } = current.definition
  const assignedId = cards.Legendary && 'id' in cards.Legendary ? cards.Legendary.id : undefined
  const canonicalId = `racer-card:${id}-legendary`
  const currentKey = 'id' in currentArt ? artworkKey(currentArt) : undefined
  const linked = linkedArtwork(racers, id)
  const choices: ArtworkChoice[] = []
  for (const item of items) {
    const key = artworkKey(item)
    if (item.kind !== 'racer-card' || item.rarity !== 'Legendary' || key === currentKey) continue
    const sourceRacerRevision = linked.get(key)
    if (item.id === canonicalId || item.id === assignedId) choices.push({ item })
    else if (sourceRacerRevision) choices.push({ item, sourceRacerRevision })
  }
  return choices
}

function artworkDialogView(title: string, confirmArtwork: () => void) {
  const dialog = element('dialog', 'admin-legendary-dialog')
  dialog.setAttribute('aria-label', editLabel)
  const surface = createUiSurface('section', 'admin-legendary-dialog-content')
  const heading = element('header', 'admin-legendary-dialog-heading')
  heading.append(element('h3', '', editLabel), element('p', 'admin-muted', title))
  const select = element('select', 'admin-announcement-input')
  const field = element('label', 'admin-announcement-field', 'Saved Legendary revision')
  field.append(select)
  const status = element('p', 'admin-muted')
  status.setAttribute('role', 'status')
  const previews = element('div', 'admin-legendary-comparison')
  const before = artworkComparison('Current art', 'Loading…')
  const after = artworkComparison('Replacement', 'Choose a revision')
  previews.append(before.figure, after.figure)
  const actions = element('div', 'admin-legendary-dialog-actions')
  const back = button('Cancel', 'admin-cup-artwork-cancel', () => dialog.close(), 'tf-menu-action')
  const confirm = button('Confirm replacement', 'admin-cup-artwork-confirm', confirmArtwork, 'tf-menu-action tf-menu-action--primary')
  actions.append(back, confirm)
  surface.append(heading, field, previews,
    element('p', 'admin-muted admin-legendary-impact', 'Racer identity, reward ownership and standings stay the same.'), status, actions)
  dialog.append(surface)
  return { dialog, before, after, select, status, back, confirm }
}

async function artworkPreview(client: CupArtworkClient, source: RacerCardSource, legendaryOnly = false) {
  if ('car' in source) return { src: racerArtwork(source.car, source.rarity), label: `Bundled ${source.rarity}` }
  const { content, revision, thumbnail } = await client.readAsset(source)
  if (content.kind !== 'racer-card' || content.artwork.type !== 'upload' || (legendaryOnly && content.rarity !== 'Legendary'))
    throw new Error('This card artwork is unavailable.')
  return { src: thumbnail?.dataUrl ?? content.artwork.dataUrl, label: content.label, revision }
}

function replacementDialog(slot: AdminCupCalendarSlot, racer: RacerRef, client: CupArtworkClient,
  apply: (body: Record<string, unknown>) => void, current: () => boolean) {
  let token = 0
  let selection: ArtworkChoice | undefined
  let choices: readonly ArtworkChoice[] = []
  const { dialog, before, after, select, status, back, confirm } =
    artworkDialogView(`${cupDisplayTitle(slot.configuration)} · ${racer.label}`, submit)
  const live = (attempt = token) => dialog.open && current() && attempt === token

  function submit() {
    if (!live() || !selection || confirm.disabled) return
    dialog.close()
    const { item: { id, revision }, sourceRacerRevision } = selection
    apply({ action: 'replace-legendary-artwork', confirmed: true, week: slot.configuration.snapshot.week,
      revision: slot.configuration.revision, expectedRacer: racer, artwork: { id, revision },
      ...(sourceRacerRevision ? { sourceRacerRevision } : {}) })
  }
  function showError(error: unknown) {
    status.textContent = error instanceof Error ? error.message : 'Could not load artwork.'
  }
  function resetSelection(message: string) {
    selection = undefined
    confirm.disabled = true
    after.clear(message)
  }
  async function previewOption() {
    const attempt = ++token
    const choice = choices.find(({ item }) => artworkKey(item) === select.value)
    resetSelection(choice ? 'Loading…' : 'Choose a revision')
    status.textContent = ''
    if (!choice) return
    const { id, revision } = choice.item
    try {
      const preview = await artworkPreview(client, { id, revision }, true)
      if (!live(attempt)) return
      after.show(preview.src, preview.label, preview.revision)
      selection = choice
      confirm.disabled = false
    } catch (error) {
      if (!live(attempt)) return
      resetSelection('Artwork unavailable')
      showError(error)
    }
  }
  async function open() {
    const attempt = ++token
    const placeholder = element('option', '', 'Choose a revision')
    placeholder.value = ''
    select.replaceChildren(placeholder)
    select.disabled = true
    resetSelection('Choose a revision')
    before.clear('Loading…')
    status.textContent = 'Loading saved artwork…'
    dialog.showModal()
    back.focus()
    try {
      const [assigned, items, racers] = await Promise.all([client.readRacer(racer), client.listAssets('racer-card'), client.listRacers()])
      if (!live(attempt)) return
      const source = cardAsset(assigned.definition, 'Legendary')
      if (!source) throw new Error('The current racer artwork is unavailable. Refresh the calendar.')
      const preview = await artworkPreview(client, source)
      if (!live(attempt)) return
      before.show(preview.src, preview.label, preview.revision)
      choices = artworkChoices(items, racers, assigned, source)
      select.append(...choices.map(artworkOption))
      select.disabled = !choices.length
      status.textContent = choices.length ? '' : 'Save a Legendary artwork revision for this racer in Content Studio.'
    } catch (error) {
      if (!live(attempt)) return
      before.clear('Artwork unavailable')
      showError(error)
    }
  }
  select.addEventListener('change', () => { void previewOption() })
  return { dialog, open }
}

export function createCupLegendaryArtwork(
  slot: AdminCupCalendarSlot, client: CupArtworkClient | undefined,
  apply: (body: Record<string, unknown>) => void, current: () => boolean,
): HTMLElement | undefined {
  const racer = slot.racerReward ?? slot.configuration.racerReward
  const reason = slot.legendaryArtworkEditUnavailableReason
  if (!racer || (!slot.legendaryArtworkEditAvailable && !reason)) return undefined
  const editor = slot.legendaryArtworkEditAvailable && !reason && client
    ? replacementDialog(slot, racer, client, apply, current) : undefined
  const section = element('div', 'admin-legendary-edit')
  const action = button(editLabel, 'admin-cup-replace-legendary', () => {
    if (current() && editor) void editor.open()
  }, 'tf-menu-action')
  action.disabled = !editor
  section.append(action)
  if (editor) {
    editor.dialog.addEventListener('close', () => { if (current()) action.focus({ preventScroll: true }) })
    section.append(editor.dialog)
  } else {
    section.append(element('p', 'admin-muted', reason ?? 'Artwork catalog unavailable.'))
  }
  return section
}
