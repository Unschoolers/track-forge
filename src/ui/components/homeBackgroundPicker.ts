import type { SeasonBackgroundAward } from '@/domain/progression/seasonBackground'
import { seasonBackgroundUrl } from '@/presentation/seasonBackground'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import { createModalFrame } from '@/ui/modals/modalFrame'

export interface HomeBackgroundOptions {
  readonly awards: readonly SeasonBackgroundAward[]
  readonly selected: string | null
  readonly save: (seasonId: string | null) => Promise<void>
}

/** Leave the session artwork in place when the player selects the default. */
export function applyHomeBackground(artwork: HTMLElement, award?: SeasonBackgroundAward): void {
  if (!award) {
    artwork.style.removeProperty('--session-artwork-image')
    return
  }
  const url = seasonBackgroundUrl(award.artwork)
  const image = `url(${JSON.stringify(url)})`
  artwork.style.setProperty('--session-artwork-image', image)
  if (typeof award.artwork !== 'object') return
  const probe = new Image()
  probe.onerror = () => {
    if (artwork.style.getPropertyValue('--session-artwork-image') === image) {
      artwork.style.removeProperty('--session-artwork-image')
    }
  }
  probe.src = url
}

/** Native selection keeps the picker usable with touch, keyboard and assistive input. */
export function createHomeBackgroundPicker(
  options: HomeBackgroundOptions, preview: (award?: SeasonBackgroundAward) => void,
) {
  const surface = createUiSurface('div', 'home-background-picker', 'dense')
  const label = element('label')
  const input = element('select')
  input.setAttribute('aria-label', 'Home background')
  input.append(new Option('Default background', ''))
  for (const award of options.awards) input.append(new Option(award.title, award.seasonId))
  input.value = options.selected ?? ''
  if (!input.value && options.selected) input.value = ''
  label.append(element('span', '', 'Home background'), input)
  surface.append(label)
  const selected = () => input.value || null
  input.addEventListener('change', () => preview(options.awards.find(award => award.seasonId === input.value)))
  return { element: surface, selected, input }
}

/** Background selection is available even when Home has no racer to place. */
export function openHomeBackgroundDialog(
  screen: HTMLElement, artwork: HTMLElement, options: HomeBackgroundOptions, trigger: HTMLElement,
): void {
  const original = options.awards.find(award => award.seasonId === options.selected)
  let busy = false
  const close = () => {
    if (busy) return
    applyHomeBackground(artwork, original)
    frame.overlay.remove()
    trigger.focus({ preventScroll: true })
  }
  const frame = createModalFrame('Home background', 'Choose an owned season background', close, 'home-background-modal', 'dismiss')
  const picker = createHomeBackgroundPicker(options, award => applyHomeBackground(artwork, award))
  if (original) applyHomeBackground(artwork, original)
  const status = element('p')
  status.setAttribute('role', 'status')
  const save = createMenuAction('Apply background', 'home-background-apply', () => { void commit() }, 'primary')
  const cancel = createMenuAction('Cancel', 'home-background-cancel', close)
  async function commit() {
    if (busy) return
    busy = true
    picker.input.disabled = save.disabled = cancel.disabled = true
    status.textContent = 'Saving background…'
    try {
      await options.save(picker.selected())
      busy = false
      frame.overlay.remove()
      trigger.focus({ preventScroll: true })
    } catch (error) {
      busy = false
      picker.input.disabled = save.disabled = cancel.disabled = false
      status.textContent = error instanceof Error ? error.message : 'Background could not be saved. Try again.'
    }
  }
  frame.overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    close()
  })
  frame.body.append(picker.element, status)
  frame.footer.append(cancel, save)
  screen.append(frame.overlay)
  picker.input.focus({ preventScroll: true })
}
