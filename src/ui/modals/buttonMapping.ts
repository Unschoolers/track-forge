import { bindButton, bindKey, DEFAULT_BINDINGS, DRIVE_ACTIONS, type DriveAction, type DriverBindings } from '@/application/controls/driverBindings'
import { button, createUiSurface, element } from '@/ui/dom'
import { BindingPress } from '@/ui/gamepad'
import type { ModalFrame } from './modalFrame'
import type { BindingSettings } from './optionsContracts'
import { optionsTabIcon } from './optionsTabs'

type Device = keyof DriverBindings
const titles = { keyboard: 'Keyboard', gamepad: 'Gamepad' }
const labels: Record<DriveAction, string> = {
  left: 'Steer left', right: 'Steer right', throttle: 'Accelerate', brake: 'Brake / drift',
  recover: 'Recover', boost: 'Boost', pause: 'Pause',
}
const keyNames: Readonly<Record<string, string>> = {
  ' ': 'Space', arrowleft: '←', arrowright: '→', arrowdown: '↓', arrowup: '↑', escape: 'Esc', shift: 'Shift',
}
const padNames = ['A / ✕', 'B / ○', 'X / □', 'Y / △', 'LB / L1', 'RB / R1', 'LT / L2', 'RT / R2',
  'View / Share', 'Menu / Options', 'LS / L3', 'RS / R3', 'D-pad ↑', 'D-pad ↓', 'D-pad ←', 'D-pad →']

export function createButtonMapping(frame: ModalFrame, settings: BindingSettings | undefined): HTMLElement {
  const section = createUiSurface('section', 'setup-section')
  const row = element('div', 'choice-row mapping-devices')
  for (const device of ['keyboard', 'gamepad'] as const) {
    const open = button('', `map-${device}`, () => openMapping(frame, device, settings, open), 'setup-choice device-button')
    open.append(optionsTabIcon(device === 'gamepad' ? 'controls' : device), element('span', '', titles[device]))
    row.append(open)
  }
  section.append(element('h3', 'setup-label', 'Button mapping'), row)
  return section
}

interface Slot {
  action: DriveAction
  index: number
  control: HTMLButtonElement
}

function slotLabel(slot: Slot, device: Device, bindings: DriverBindings): string {
  if (device === 'gamepad') return padNames[bindings.gamepad[slot.action]] ?? ''
  const key = bindings.keyboard[slot.action][slot.index] ?? ''
  return keyNames[key] ?? key.toUpperCase()
}

function mappingRows(device: Device, bindings: DriverBindings, choose: (slot: Slot) => void) {
  const list = createUiSurface('section', 'setup-section mapping-list')
  const slots: Slot[] = []
  for (const action of DRIVE_ACTIONS) {
    const row = element('div', 'mapping-row')
    row.append(element('strong', '', labels[action]))
    const count = device === 'gamepad' ? 1 : bindings.keyboard[action].length
    for (let index = 0; index < count; index++) {
      const control = button('', `bind-${action}-${index}`, () => choose({ action, index, control }), 'setup-choice binding-key')
      slots.push({ action, index, control })
      row.append(control)
    }
    list.append(row)
  }
  return { slots, list }
}

function menuGuide(device: Device): HTMLElement {
  const guide = createUiSurface('section', 'setup-section mapping-guide')
  guide.append(element('h3', 'setup-label', 'Menus'), element('p', '', device === 'keyboard'
    ? 'Tab to move · Enter to select · Esc to go back'
    : 'Left stick to point · Right stick to scroll · D-pad to focus'))
  if (device === 'gamepad') guide.append(element('p', '', 'A / ✕ to select · B / ○ to go back'))
  return guide
}

/** One draft per device. Nothing reaches the active controls until Save succeeds. */
function openMapping(frame: ModalFrame, device: Device, settings: BindingSettings | undefined, opener: HTMLButtonElement): void {
  const card = frame.header.parentElement
  if (!card) return
  const content = [...card.children]
  const scroll = frame.body.scrollTop
  const close = () => {
    card.classList.remove('binding-editor')
    card.replaceChildren(...content)
    card.setAttribute('aria-label', 'Options')
    frame.body.scrollTop = scroll
    opener.focus({ preventScroll: true })
  }
  const header = element('header', 'modal-header')
  const back = button('←', 'cancel-bindings', close, 'modal-close modal-back')
  back.setAttribute('aria-label', 'Back to Controls')
  const heading = element('div')
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  heading.append(element('h2', 'modal-title', titles[device]), status)
  header.append(back, heading)
  const body = element('div', 'modal-body mapping-body')
  const footer = element('footer', 'modal-footer')
  const editor = mappingDraft(device, settings?.read() ?? DEFAULT_BINDINGS, status)
  const reset = button('Reset', 'reset-bindings', editor.reset, 'button')
  const save = button('Save', 'save-bindings', () => {
    if (settings?.save(editor.read())) close()
    else status.textContent = 'Couldn’t save on this device. Try again.'
  }, 'button button-primary')
  body.append(editor.list, menuGuide(device))
  footer.append(reset, save)
  card.classList.add('binding-editor')
  card.setAttribute('aria-label', titles[device])
  card.replaceChildren(header, body, footer)
  back.focus({ preventScroll: true })
}

function mappingDraft(device: Device, initial: DriverBindings, status: HTMLElement) {
  let draft = initial
  let active: Slot | undefined
  const hint = device === 'keyboard' ? 'Select a key to change it.' : 'Left stick steers. Select a button to remap.'
  const { slots, list } = mappingRows(device, draft, slot => {
    if (active?.control === slot.control) return finish(hint)
    slot.control.focus({ preventScroll: true })
    active = slot
    slot.control.classList.add('active')
    slot.control.textContent = 'Cancel'
    slot.control.setAttribute('aria-label', 'Cancel assignment')
    status.textContent = device === 'keyboard' ? 'Press a key. Esc cancels.' : 'Press a gamepad button. Esc cancels.'
  })
  function finish(message: string) {
    active = undefined
    for (const slot of slots) {
      const name = slotLabel(slot, device, draft)
      slot.control.textContent = name
      slot.control.classList.remove('active')
      slot.control.setAttribute('aria-label', `${labels[slot.action]} · ${name}`)
    }
    status.textContent = message
  }
  function assign(next: DriverBindings | undefined) {
    if (!next) {
      status.textContent = 'Reserved input. Choose another or press Esc.'
      return
    }
    const swapped = DRIVE_ACTIONS.filter(action => next[device][action] !== draft[device][action])
    draft = next
    finish(swapped.length > 1 ? 'Assignments swapped. Save to apply.' : 'Save to apply changes.')
  }
  list.addEventListener('keydown', event => {
    if (!active || event.key === 'Tab') return
    event.preventDefault()
    event.stopPropagation()
    if (event.repeat || event.isComposing || event.ctrlKey || event.altKey || event.metaKey) return
    if (event.key === 'Escape') finish(hint)
    else if (device === 'keyboard') assign(bindKey(draft, active.action, active.index, event.key))
  })
  list.addEventListener(BindingPress.type, event => {
    if (!active || !(event instanceof BindingPress)) return
    event.preventDefault()
    if (device === 'gamepad') assign(bindButton(draft, active.action, event.index))
    else finish(hint)
  })
  list.addEventListener('focusout', event => {
    if (event.target === active?.control) finish(hint)
  })
  finish(hint)
  return { list, read: () => draft, reset: () => {
    draft = { ...draft, [device]: DEFAULT_BINDINGS[device] }
    finish('Defaults restored. Save to apply.')
  } }
}
