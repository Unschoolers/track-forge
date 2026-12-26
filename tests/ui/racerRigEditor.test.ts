// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { createRacerRigEditor } from '@/ui/admin/contentStudio/racerRigEditor'
import { createRacerClient } from '@/ui/admin/contentStudio/racerClient'
import { loadRigProfile } from '@/presentation/racerMotion/rigEditing'

const animation = vi.hoisted(() => ({ play: vi.fn(), stop: vi.fn(), tap: vi.fn(), intensity: vi.fn() }))
vi.mock('@/ui/admin/contentStudio/racerRigPreview', () => ({ createRigPreview: () => animation }))
const key = 'src/assets/avatars/s1-red.webp'
let editor: ReturnType<typeof createRacerRigEditor>

function control<T extends HTMLElement>(selector: string): T {
  const node = editor.querySelector<T>(selector)
  if (!node) throw new Error(`Missing control: ${selector}`)
  return node
}
function action(name: string) { return control<HTMLButtonElement>(`[data-action="racer-rig-${name}"]`) }
function slide(name: string, value: string) {
  const input = control<HTMLInputElement>(`input[aria-label="${name}"]`)
  input.value = value
  input.dispatchEvent(new Event('input'))
}
beforeEach(async () => {
  vi.clearAllMocks()
  localStorage.clear()
  Object.defineProperty(HTMLImageElement.prototype, 'decode', { configurable: true, value: vi.fn(async () => {}) })
  editor = createRacerRigEditor(createRacerClient(vi.fn(async () => ({ items: [] }))))
  document.body.append(editor)
  await editor.refresh()
  await vi.waitFor(() => expect(control<HTMLElement>('.racer-rig-workspace').hidden).toBe(false))
})
afterEach(() => { editor.dispose(); editor.remove(); vi.restoreAllMocks() })

it('adjusts a selected landmark, saves intensity and coordinates, then reloads the same profile', async () => {
  action('head').click()
  slide('Horizontal', '180')
  slide('Movement intensity', '55')
  expect(editor.dirty()).toBe(true)
  action('save').click()
  expect(editor.dirty()).toBe(false)
  expect(loadRigProfile(localStorage, key)).toMatchObject({ intensity: .55, rig: { head: [180, 43] } })
  editor.dispose(); editor.remove()
  editor = createRacerRigEditor(createRacerClient(vi.fn(async () => ({ items: [] }))))
  document.body.append(editor)
  await editor.refresh()
  await vi.waitFor(() => expect(control<HTMLInputElement>('input[aria-label="Movement intensity"]').value).toBe('55'))
})

it('plays idle, accepts a tap from the artwork or button, updates intensity and stops on suspension', () => {
  action('play').click()
  expect(animation.play).toHaveBeenCalledWith(expect.objectContaining({ intensity: 1 }))
  control<HTMLCanvasElement>('.racer-rig-canvas').click()
  action('tap').click()
  expect(animation.tap).toHaveBeenCalledTimes(2)
  slide('Movement intensity', '40')
  expect(animation.intensity).toHaveBeenLastCalledWith(.4)
  editor.suspend()
  expect(animation.stop).toHaveBeenCalled()
  expect(action('tap').disabled).toBe(true)
  expect(editor.dirty()).toBe(true)
})

it('keeps an unsaved rig when the artwork switch is cancelled', () => {
  slide('Movement intensity', '30')
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false)
  const picker = control<HTMLSelectElement>('[aria-label="Racer artwork"]')
  picker.value = 'src/assets/avatars/s1-yellow-legendary.webp'
  picker.dispatchEvent(new Event('change'))
  expect(confirm).toHaveBeenCalled()
  expect(picker.value).toBe(key)
  expect(editor.dirty()).toBe(true)
})

it('moves a joint with touch-style pointer coordinates at a scaled portrait size', () => {
  const overlay = control<HTMLElement>('.racer-rig-overlay')
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 50, 210, 280))
  const send = (name: string, x: number, y: number) => overlay.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, clientX: x, clientY: y }))
  send('pointerdown', 120, 75)
  send('pointermove', 130, 80)
  send('pointerup', 130, 80)
  action('save').click()
  expect(loadRigProfile(localStorage, key).rig.head).toEqual([220, 60])
})

it('shows short codes and full joint names, without relying on colors', () => {
  expect(action('head').textContent).toBe('HD')
  expect(action('hair').textContent).toBe('HR')
  expect(action('eye0').textContent).toBe('LE')
  expect(action('eye1').textContent).toBe('RE')
  expect(action('eye0').getAttribute('aria-label')).toBe('Left eye')
  expect(action('eye1').getAttribute('aria-label')).toBe('Right eye')
  const picker = control<HTMLSelectElement>('select[aria-label="Selected joint"]')
  expect([...picker.options].map(option => option.text)).toContain('LE – Left eye')
  picker.value = 'eye1'
  picker.dispatchEvent(new Event('change'))
  expect(action('eye1').getAttribute('aria-pressed')).toBe('true')
  expect(editor.dirty()).toBe(false)
})

it('uses E for a single visible eye and hides the absent eye', () => {
  action('eye1').click()
  const count = control<HTMLSelectElement>('select[aria-label="Visible eyes"]')
  count.value = '1'
  count.dispatchEvent(new Event('change'))
  expect(action('eye0').textContent).toBe('E')
  expect(action('eye1').hidden).toBe(true)
  expect(action('head').getAttribute('aria-pressed')).toBe('true')
})

function scaledOverlay() {
  const overlay = control<HTMLElement>('.racer-rig-overlay')
  vi.spyOn(overlay, 'getBoundingClientRect').mockReturnValue(new DOMRect(20, 50, 210, 280))
  return overlay
}
function pointer(target: Element, name: string, x: number, y: number) {
  target.dispatchEvent(new MouseEvent(name, { bubbles: true, button: 0, clientX: x, clientY: y }))
}
function selectJoint(id: string) {
  const picker = control<HTMLSelectElement>('select[aria-label="Selected joint"]')
  picker.value = id
  picker.dispatchEvent(new Event('change'))
}

it('zooms and fits the art without editing the rig, with a separate pan mode', () => {
  const image = control<HTMLImageElement>('.racer-rig-image')
  const value = control<HTMLOutputElement>('.racer-rig-zoom-value')
  const overlay = scaledOverlay()
  expect(value.textContent).toBe('100%')
  action('zoom-in').click()
  expect(value.textContent).toBe('150%')
  const centered = image.style.transform
  expect(centered).toContain('scale(1.5)')
  action('pan').click()
  expect(action('pan').getAttribute('aria-pressed')).toBe('true')
  pointer(overlay, 'pointerdown', 120, 100)
  pointer(overlay, 'pointermove', 100, 80)
  pointer(overlay, 'pointerup', 100, 80)
  expect(image.style.transform).not.toBe(centered)
  expect(editor.dirty()).toBe(false)
  action('zoom-out').click()
  expect(value.textContent).toBe('100%')
  expect(action('pan').getAttribute('aria-pressed')).toBe('false')
  action('zoom-in').click()
  action('zoom-fit').click()
  expect(value.textContent).toBe('100%')
  expect(image.style.transform).toBe('translate(0%, 0%) scale(1)')
  expect(editor.dirty()).toBe(false)
})

it('maps a zoomed tap back to unscaled artwork coordinates when selecting an offscreen joint', () => {
  const overlay = scaledOverlay()
  action('zoom-in').click()
  selectJoint('prop')
  // At 150%, selected prop [298,206] centers to translation [-210,-29].
  // Scaled portrait client [134,187] is projected frame [228,274].
  pointer(overlay, 'pointerdown', 134, 187)
  pointer(overlay, 'pointerup', 134, 187)
  action('save').click()
  expect(loadRigProfile(localStorage, key).rig.prop).toEqual([292, 202])
})

it('hides zoom and the named joint selector while playing and keeps zoom when returning to edit', () => {
  action('zoom-in').click()
  action('play').click()
  expect(action('zoom-in').closest('[hidden]')).not.toBeNull()
  expect(control('select[aria-label="Selected joint"]').closest('[hidden]')).not.toBeNull()
  action('play').click()
  expect(action('zoom-in').closest('[hidden]')).toBeNull()
  expect(control('.racer-rig-zoom-value').textContent).toBe('150%')
})
