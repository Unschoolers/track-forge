import type { Track } from '@/domain/model'
import { isTrackTag, MAX_TRACK_TAGS, TRACK_TAGS, type TrackTagId } from '@/domain/track/trackDiscovery'
import { button, element } from '@/ui/dom'

export function createTagPicker(selected: Set<TrackTagId>, prefix: string, label: string): HTMLElement {
  for (const tag of selected) if (!isTrackTag(tag)) selected.delete(tag)
  const group = element('div', 'track-tag-editor')
  group.setAttribute('role', 'group')
  group.setAttribute('aria-label', label)
  const controls = new Map<TrackTagId, HTMLButtonElement>()
  const count = element('span', 'name-label')
  count.setAttribute('aria-live', 'polite')
  const refresh = () => {
    count.textContent = `TAGS · ${selected.size}/${MAX_TRACK_TAGS}${prefix === 'first-save-tag' ? ' · OPTIONAL' : ''}`
    controls.forEach((control, id) => {
      const active = selected.has(id)
      control.setAttribute('aria-pressed', String(active))
      control.classList.toggle('active', active)
      control.disabled = !active && selected.size >= MAX_TRACK_TAGS
    })
  }
  group.append(count)
  for (const tag of TRACK_TAGS) {
    const control = button(tag.label, `${prefix}-${tag.id}`, () => {
      if (selected.has(tag.id)) selected.delete(tag.id)
      else if (selected.size < MAX_TRACK_TAGS) selected.add(tag.id)
      refresh()
    }, 'track-library-filter-button track-card-tag-option')
    controls.set(tag.id, control)
    group.append(control)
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
