import type { Track } from '@/domain/model'
import { isTrackTag, MAX_TRACK_TAGS, TRACK_TAGS, type TrackTagId } from '@/domain/track/trackDiscovery'
import { button, element, labelGroup, setChoiceActive } from '@/ui/dom'

export function createTagButtons(group: HTMLElement, selected: Set<TrackTagId>, options: {
  prefix: string; className: string; change: () => void
}) {
  const buttons = new Map<TrackTagId, HTMLButtonElement>()
  for (const { id, label } of TRACK_TAGS) {
    const control = button(label, `${options.prefix}-${id}`, () => {
      if (selected.has(id)) selected.delete(id)
      else if (selected.size < MAX_TRACK_TAGS) selected.add(id)
      options.change()
    }, `track-library-filter-button ${options.className}`)
    if (options.prefix === 'library-tag') control.dataset.tag = id
    buttons.set(id, control)
    group.append(control)
  }
  return () => buttons.forEach((control, id) => {
    const active = selected.has(id)
    setChoiceActive(control, active)
    control.disabled = !active && selected.size >= MAX_TRACK_TAGS
  })
}

export function createTagPicker(selected: Set<TrackTagId>, prefix: string, label: string): HTMLElement {
  for (const tag of selected) if (!isTrackTag(tag)) selected.delete(tag)
  const group = labelGroup(element('div', 'track-tag-editor'), label)
  const count = element('span', 'name-label')
  count.setAttribute('aria-live', 'polite')
  group.append(count)
  const sync = createTagButtons(group, selected, { prefix, className: 'track-card-tag-option', change: refresh })
  function refresh() {
    count.textContent = `TAGS · ${selected.size}/${MAX_TRACK_TAGS}${prefix === 'first-save-tag' ? ' · OPTIONAL' : ''}`
    sync()
  }
  refresh()
  return group
}

export function createSavedTagEditor(track: Track, save: (tags: readonly TrackTagId[]) => void): HTMLElement {
  const draftTags = new Set(track.tags ?? [])
  const editor = createTagPicker(draftTags, `tag-${track.id}`, `Tags for ${track.name}`)
  if (track.shortCode) editor.append(element('span', 'track-card-tag-note', 'Republish to update marketplace tags.'))
  editor.append(button('Save tags', `save-tags-${track.id}`, () => {
    save([...draftTags])
  }, 'track-library-filter-button track-card-tag-save'))
  return editor
}
