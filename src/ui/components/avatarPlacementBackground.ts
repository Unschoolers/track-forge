import type { SeasonBackgroundAward } from '@/domain/progression/seasonBackground'
import { createHomeBackgroundPicker, type HomeBackgroundOptions } from '@/ui/components/homeBackgroundPicker'

export type PlacementBackground = HomeBackgroundOptions & { preview: (award?: SeasonBackgroundAward) => void }

/** Keep background persistence independent of device-local placement. */
export function createPlacementBackground(options: PlacementBackground, toolbar: HTMLElement, status: HTMLElement) {
  let saved = options.selected
  let busy = false
  const picker = createHomeBackgroundPicker(options, options.preview)
  function restore() {
    picker.input.value = saved ?? ''
    options.preview(options.awards.find(award => award.seasonId === saved))
  }
  async function persist(done: () => void) {
    const selected = picker.selected()
    busy = true
    toolbar.inert = true
    status.textContent = 'Saving background…'
    try {
      await options.save(selected)
      saved = selected
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Background could not be saved. Try again.'
      return
    } finally {
      busy = false
      toolbar.inert = false
    }
    done()
  }
  function saveIfChanged(done: () => void): boolean {
    if (busy || picker.selected() === saved) return false
    void persist(done)
    return true
  }
  return { element: picker.element, restore, saveIfChanged, isBusy: () => busy }
}
