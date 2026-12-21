import remix from '@/assets/music/turbo-arpeggio-remix.mp3?url&no-inline'
import standard from '@/assets/music/main-menu.mp3?url&no-inline'
import { REMIX_TRACK } from '@/domain/progression/seasonMedia'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import type { SeasonLibrary } from './library'

export function createMusicEditor(library: SeasonLibrary, changed: () => void) {
  const group = createUiSurface('section', 'season-fields season-music', 'dense')
  const label = element('label')
  const select = element('select')
  select.setAttribute('aria-label', 'Home music')
  select.append(new Option('Standard home music', ''), new Option('Turbo Arpeggio (Remix)', REMIX_TRACK))
  select.value = library.homeTrack() ?? ''
  label.append(element('span', '', 'Home music'), select)
  const preview = element('audio')
  preview.preload = 'none'
  preview.controls = true
  preview.setAttribute('aria-label', 'Preview home music')
  const status = element('p', 'season-hint')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Save music', 'season-save-music', () => { void write() })
  const track = () => select.value === REMIX_TRACK ? REMIX_TRACK : null
  function refresh() {
    preview.src = track() ? remix : standard
    save.disabled = track() === library.homeTrack()
    status.textContent = save.disabled ? 'Plays on Home while this season is live.' : 'Preview only until you save music.'
  }
  async function write() {
    const pending = library.saveMusic(track())
    changed()
    status.textContent = 'Saving music…'
    try {
      await pending
      save.disabled = true
      status.textContent = 'Home music saved.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not save home music.'
    } finally {
      changed()
    }
  }
  select.addEventListener('change', refresh)
  preview.addEventListener('error', () => { status.textContent = 'Music preview unavailable.' })
  refresh()
  group.append(label, preview, save, status)
  return group
}
