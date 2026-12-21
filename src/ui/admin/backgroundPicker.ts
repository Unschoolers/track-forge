import { decodeAssetRef, sameBackground, type CardBackground } from '@/domain/contentStudio/cardBackground'
import type { StudioSummary } from '@/domain/contentStudio/catalog'
import { BUILT_IN_BACKGROUNDS } from '@/presentation/cardBackground'
import { createUiSurface, element } from '@/ui/dom'
import { createMenuAction } from '@/ui/menu/menuControls'
import './backgroundPicker.css'

export type ListBackgrounds = () => Promise<readonly StudioSummary[]>
const REVISION_LENGTH = 8

function key(value: CardBackground | undefined) {
  return typeof value === 'object' ? `${value.id}@${value.revision}` : value ?? ''
}

export function createBackgroundPicker(options: {
  list: ListBackgrounds
  inherit?: string
  promotion?: boolean
  select: (value: CardBackground | undefined) => void
}) {
  const root = createUiSurface('div', 'card-background-picker')
  const label = element('label')
  const picker = element('select')
  picker.setAttribute('aria-label', options.promotion ? 'Startup image' : 'Card background')
  label.append(element('span', '', options.promotion ? 'Image' : 'Background'), picker)
  const failure = element('div', 'background-picker-error')
  failure.setAttribute('role', 'status')
  failure.hidden = true
  const retry = createMenuAction('Retry', 'background-retry', () => { void load() })
  failure.append(element('span', '', 'Couldn’t load saved backgrounds.'), retry)
  root.append(label, failure)
  const choices = new Map<string, CardBackground>()
  let selected: CardBackground | undefined
  let retained: HTMLOptionElement | undefined

  function add(value: CardBackground, name: string) {
    const id = key(value)
    if (choices.has(id)) return
    choices.set(id, value)
    picker.add(new Option(name, id))
  }
  if (options.inherit) picker.add(new Option(options.inherit, ''))
  if (!options.promotion) for (const item of BUILT_IN_BACKGROUNDS) add(item.id, item.label)
  function set(value: CardBackground | undefined) {
    if (sameBackground(value, selected) && picker.value === key(value)) return
    selected = value
    retained?.remove()
    retained = undefined
    if (typeof value === 'object' && !choices.has(key(value))) {
      retained = new Option(`Saved scene · ${value.revision.slice(0, REVISION_LENGTH)}`, key(value))
      picker.add(retained)
    }
    picker.value = key(value)
  }
  async function load() {
    failure.hidden = true
    picker.setAttribute('aria-busy', 'true')
    try {
      const items = await options.list()
      for (const item of items) {
        if (item.kind !== 'card-background' || item.state !== 'published') continue
        const ref = decodeAssetRef({ id: item.id, revision: item.revision })
        if (ref) add(ref, `${item.label} · ${ref.revision.slice(0, REVISION_LENGTH)}`)
      }
      retained?.remove()
      retained = undefined
      set(selected)
    } catch (error) {
      failure.hidden = false
      failure.title = error instanceof Error ? error.message : 'Background library unavailable.'
    } finally {
      picker.removeAttribute('aria-busy')
    }
  }
  picker.addEventListener('change', () => {
    const value = choices.get(picker.value)
    if (!value && !(options.inherit && picker.value === '')) return set(selected)
    set(value)
    options.select(value)
  })
  void load()
  return { element: root, set }
}
