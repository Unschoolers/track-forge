import { STANDARD_BUTTON_COUNT } from '@/application/controls/driverBindings'
import { createGamepadMenu } from './menu/gamepadMenu'

export { BindingPress } from './menu/gamepadMenu'

const MAX_FRAME_MS = 50
const HIGHEST_BIT = 31

interface GamepadHost {
  readonly root: HTMLElement
  driving(): boolean
  drive(pad: Gamepad | undefined, pressed: number | undefined): void
  back(): void
}

function standardPad(): Gamepad | undefined {
  try {
    for (const pad of navigator.getGamepads()) {
      if (pad?.connected && pad.mapping === 'standard') return pad
    }
  } catch (error) {
    // Permissions Policy may disable controllers in embedded browsers.
    if (!(error instanceof DOMException && error.name === 'SecurityError')) throw error
  }
  return undefined
}

function buttonMask(pad: Gamepad): number {
  let mask = 0
  for (let index = 0; index < STANDARD_BUTTON_COUNT; index++) {
    if (pad.buttons[index]?.pressed) mask |= 1 << index
  }
  return mask
}

/** Poll only a connected standard pad in the foreground. A held button never clicks into a new screen. */
export function connectGamepad(host: GamepadHost): () => void {
  if (typeof navigator.getGamepads !== 'function') return () => undefined
  let menu: ReturnType<typeof createGamepadMenu> | undefined
  let frame: number | undefined
  let previous = 0
  let lastIndex: number | undefined
  let driving = false
  let lastTime = 0
  const release = () => {
    if (driving) host.drive(undefined, undefined)
    driving = false
    menu?.hide()
  }
  const stop = () => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    frame = undefined
    lastIndex = undefined
    lastTime = 0
    release()
    menu?.destroy()
    menu = undefined
  }
  const sample = (time: number) => {
    const pad = standardPad()
    if (!pad) return stop()
    const held = buttonMask(pad)
    if (lastIndex !== pad.index) {
      release()
      lastIndex = pad.index
      previous = held
    }
    const edges = held & ~previous
    previous = held
    const nowDriving = host.driving()
    if (driving !== nowDriving) {
      release()
      driving = nowDriving
    }
    if (nowDriving) deliverDriving(host, pad, edges)
    else {
      menu ??= createGamepadMenu(host.root, host.back)
      menu.sample(pad.axes, edges ? HIGHEST_BIT - Math.clz32(edges) : undefined, Math.min(MAX_FRAME_MS, time - lastTime))
    }
    lastTime = time
    frame = requestAnimationFrame(sample)
  }
  const wake = () => {
    if (frame !== undefined || document.hidden || !document.hasFocus()) return
    if (standardPad()) frame = requestAnimationFrame(sample)
  }
  const visibility = () => document.hidden ? stop() : wake()
  const disconnect = (event: GamepadEvent) => {
    if (event.gamepad.index === lastIndex) stop()
    wake()
  }
  window.addEventListener('gamepadconnected', wake)
  window.addEventListener('gamepaddisconnected', disconnect)
  window.addEventListener('blur', stop)
  window.addEventListener('focus', wake)
  document.addEventListener('visibilitychange', visibility)
  wake()
  return () => {
    stop()
    window.removeEventListener('gamepadconnected', wake)
    window.removeEventListener('gamepaddisconnected', disconnect)
    window.removeEventListener('blur', stop)
    window.removeEventListener('focus', wake)
    document.removeEventListener('visibilitychange', visibility)
  }
}

function deliverDriving(host: GamepadHost, pad: Gamepad, edges: number): void {
  if (!edges) { host.drive(pad, undefined); return }
  for (let index = 0; index < STANDARD_BUTTON_COUNT; index++) {
    if ((edges & (1 << index)) && host.driving()) host.drive(pad, index)
  }
}
