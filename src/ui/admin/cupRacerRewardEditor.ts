import { adminDialogs, reviewButton } from './adminDialog'
import { cardAsset, racerRef, type AssetRef, type RacerCardSource, type RacerRecord, type RacerRef } from '@/domain/contentStudio/racers'
import type { AdminCupCalendarSlot } from '@/domain/race/adminCupCalendar'
import { button, element, statusText } from '@/ui/dom'
import { populateRacerChoices } from './contentStudio/racerChoices'
import { artIdentity, racerIdentity } from './contentStudio/racerIdentity'
import type { RacerClient } from './contentStudio/racerClient'
import { createCupArtworkPreview, readCupArtworkPreview } from './cupRewardArtworkPreview'

export type CupRacerRewardClient = Pick<RacerClient, 'listRacers'> & Partial<Pick<RacerClient, 'readRacer' | 'readAsset'>>

const editorLabel = 'Edit racer reward'
const impact = 'This changes every card tier, the portraits and the matching Home artwork and rig where available. Standings and award eligibility stay the same.'

function racerChoiceKey({ id, revision }: RacerRef) {
  return `${id}:${revision}`
}

function useCurrentChoice(select: HTMLSelectElement, current: RacerRef | null) {
  const key = current ? racerChoiceKey(current) : ''
  if (current && ![...select.options].some(option => option.value === key)) {
    const existing = element('option', '', `${current.label} · Current · ${racerIdentity(current)}`)
    existing.value = key
    select.append(existing)
  }
  select.value = key
  return key
}

function racerRewardPreview(slot: AdminCupCalendarSlot, client: CupRacerRewardClient, current: () => boolean) {
  const preview = createCupArtworkPreview('Legendary preview', '')
  preview.figure.classList.add('admin-calendar-racer-preview')
  preview.figure.hidden = true
  let generation = 0

  async function resolveSource(pinned: RacerRef | null, selected?: RacerRecord): Promise<RacerCardSource | undefined> {
    if (selected) return cardAsset(selected.definition, 'Legendary')
    if (!pinned) return { car: slot.configuration.snapshot.car, rarity: 'Legendary' }
    if (pinned.bundledCards?.Legendary) return pinned.bundledCards.Legendary
    const exact = await client.readRacer?.(pinned)
    return exact ? cardAsset(exact.definition, 'Legendary') : undefined
  }

  async function show(pinned: RacerRef | null, selected?: RacerRecord, identify?: (artwork: AssetRef) => void) {
    const token = ++generation
    const latest = () => current() && token === generation
    preview.figure.hidden = false
    preview.clear('Loading artwork…')
    try {
      const source = await resolveSource(pinned, selected)
      if (source && 'id' in source && current()) identify?.(source)
      if (!latest()) return false
      if (!source) throw new Error('Artwork preview unavailable.')
      const artwork = await readCupArtworkPreview(source, client.readAsset ? { readAsset: client.readAsset } : undefined)
      if (latest()) preview.show(artwork.src, artwork.label, artwork.revision)
    } catch (error) {
      if (latest()) preview.clear(error instanceof Error ? error.message : 'Artwork preview unavailable.')
    }
    return latest()
  }
  return { figure: preview.figure, show }
}

function racerRewardEditor(slot: AdminCupCalendarSlot, apply: (body: Record<string, unknown>) => void, current: () => boolean, client: CupRacerRewardClient) {
  const details = element('details', 'admin-calendar-racer-editor')
  const select = element('select', 'admin-announcement-input')
  const field = element('label', 'admin-announcement-field', 'Cup racer reward')
  field.append(select)
  const status = statusText('admin-muted')
  const expectedRacer = slot.racerReward ?? slot.configuration.racerReward ?? null
  const currentRacer = element('p', 'admin-muted', expectedRacer ? `Current: ${racerIdentity(expectedRacer)}` : 'Current: Featured vehicle racer')
  const selectedIdentity = element('p', 'admin-muted')
  const preview = racerRewardPreview(slot, client, current)
  let expectedKey = ''
  let racers: readonly RacerRecord[] = []
  let loading = false
  const save = reviewButton('Save racer reward', 'admin-cup-edit-racer', async () => {
    const option = select.selectedOptions[0]
    if (!current() || save.disabled || !option) return
    const selected = selectedRacer()
    if (select.value && !selected) return
    const racerReward = selected ? racerRef(selected) : null
    const label = selected ? option.text : 'the featured vehicle racer'
    if (!await adminDialogs.confirm(`Use ${label} for every reward tier in this Cup? ${impact}`, 'Update racer')) return
    apply({ action: 'edit-racer-reward', week: slot.configuration.snapshot.week, revision: slot.configuration.revision,
      confirmed: true, expectedRacer, racerReward })
  }, 'tf-menu-action tf-menu-action--primary')
  save.disabled = select.disabled = true
  function selectedRacer() {
    return racers.find(item => `${item.definition.id}:${item.revision}` === select.value)
  }
  function identifyCurrentArtwork(artwork: AssetRef) {
    if (expectedRacer) currentRacer.textContent = `Current: ${racerIdentity(expectedRacer)} · ${artIdentity(artwork)}`
  }
  function updateSelection() {
    const changed = !select.disabled && select.value !== expectedKey
    save.disabled = true
    const selected = selectedRacer()
    selectedIdentity.textContent = selected && changed ? `Selected: ${racerIdentity(racerRef(selected))}` : ''
    const identify = changed ? undefined : identifyCurrentArtwork
    void preview.show(select.value ? expectedRacer : null, selected, identify).then(latest => { if (latest) save.disabled = !changed })
  }
  select.addEventListener('change', updateSelection)
  const fields = element('div', 'admin-calendar-racer-fields')
  fields.append(currentRacer, element('p', 'admin-muted', impact), field, selectedIdentity)
  const content = element('div', 'admin-calendar-racer-content')
  content.append(fields, preview.figure, status, save)
  details.append(element('summary', '', editorLabel), content)

  async function load() {
    if (!details.open || !select.disabled || !current() || loading) return
    loading = true
    status.textContent = 'Loading racers…'
    try {
      const items = await client.listRacers()
      if (!current()) return
      racers = populateRacerChoices(select, items)
      expectedKey = useCurrentChoice(select, expectedRacer)
      select.disabled = false
      status.textContent = ''
      updateSelection()
    } catch (error) {
      if (current()) status.textContent = error instanceof Error ? error.message : 'Could not load racers.'
    } finally {
      loading = false
    }
  }
  details.addEventListener('toggle', () => { void load() })
  return details
}

export function createCupRacerRewardEditor(slot: AdminCupCalendarSlot, apply: (body: Record<string, unknown>) => void,
  current: () => boolean, client?: CupRacerRewardClient): HTMLElement | undefined {
  const { racerEditAvailable, racerEditUnavailableReason } = slot
  if (racerEditAvailable && client) return racerRewardEditor(slot, apply, current, client)
  if (!racerEditAvailable && !racerEditUnavailableReason) return undefined
  const section = element('div', 'admin-calendar-racer-lock')
  const action = button(editorLabel, 'admin-cup-edit-racer-locked', () => undefined, 'tf-menu-action')
  action.disabled = true
  section.append(action, element('p', 'admin-muted', racerEditUnavailableReason ?? 'Racer catalog unavailable.'))
  return section
}
