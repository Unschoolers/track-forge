// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { createAdminNavigation } from '@/ui/admin/adminNavigation'
import { attachShortcutHold } from '@/ui/admin/adminShortcuts'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  document.body.replaceChildren()
})

function pointer(type: string, x = 0) {
  const event = new MouseEvent(type, { bubbles: true, button: 0, clientX: x })
  Object.defineProperties(event, { pointerType: { value: 'touch' }, isPrimary: { value: true } })
  return event
}

it('opens on a hold and cancels on movement, scroll and release', () => {
  vi.useFakeTimers()
  const control = document.createElement('button')
  const show = vi.fn()
  attachShortcutHold(control, show)
  control.dispatchEvent(pointer('pointerdown'))
  control.dispatchEvent(pointer('pointermove', 20))
  vi.advanceTimersByTime(600)
  control.dispatchEvent(pointer('pointerdown'))
  document.dispatchEvent(new Event('scroll'))
  vi.advanceTimersByTime(600)
  control.dispatchEvent(pointer('pointerdown'))
  control.dispatchEvent(pointer('pointerup'))
  vi.advanceTimersByTime(600)
  expect(show).not.toHaveBeenCalled()
  control.dispatchEvent(pointer('pointerdown'))
  vi.advanceTimersByTime(600)
  expect(show).toHaveBeenCalledOnce()
  const click = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 })
  expect(control.dispatchEvent(click)).toBe(false)
})

it('offers a keyboard-accessible action picker and restores focus on close', () => {
  const open = vi.fn()
  const navigation = createAdminNavigation([{ id: 'cups', label: 'Cup Studio', action: 'admin-cups' }], vi.fn(), open)
  document.body.append(navigation.element)
  const dialog = navigation.element.querySelector('dialog')
  if (!dialog) throw new Error('Missing shortcuts dialog')
  dialog.showModal = vi.fn(() => { dialog.open = true })
  dialog.close = vi.fn(() => { dialog.open = false; dialog.dispatchEvent(new Event('close')) })
  const quick = navigation.element.querySelector<HTMLButtonElement>('[data-action="admin-nav-desktop-quick-actions"]')
  quick?.click()
  expect(dialog.open).toBe(true)
  // Chromium sends the release click to the new modal after a touch hold.
  dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  expect(dialog.open).toBe(true)
  dialog.dispatchEvent(pointer('pointerdown'))
  dialog.dispatchEvent(new MouseEvent('click', { bubbles: true, detail: 1 }))
  expect(dialog.open).toBe(false)
  quick?.click()
  dialog.querySelector<HTMLButtonElement>('[data-action="admin-shortcut-cup-schedule"]')?.click()
  expect(open).toHaveBeenCalledWith('cup-schedule')
  expect(dialog.open).toBe(false)
  quick?.click()
  dialog.querySelector<HTMLButtonElement>('[data-action="admin-shortcuts-close"]')?.click()
  expect(document.activeElement).toBe(quick)
})

it('searches available actions and stores only the chosen action id', () => {
  localStorage.clear()
  const changed = vi.fn()
  const navigation = createAdminNavigation([{ id: 'analytics', label: 'Analytics', action: 'admin-analytics' }], vi.fn(), vi.fn(), changed)
  const dialog = navigation.element.querySelector('dialog')
  if (!dialog) throw new Error('Missing dialog')
  dialog.showModal = () => { dialog.open = true }
  navigation.element.querySelector<HTMLButtonElement>('[data-action="admin-nav-desktop-quick-actions"]')?.click()
  const input = dialog.querySelector('input')
  if (!input) throw new Error('Missing search')
  input.value = 'pay'
  input.dispatchEvent(new Event('input'))
  expect(dialog.textContent).not.toContain('View analytics')
  dialog.querySelector<HTMLButtonElement>('[data-action="admin-pin-payments"]')?.click()
  expect(localStorage.getItem('wheeligans:admin:shortcuts')).toBe('["payments"]')
  expect(changed).toHaveBeenCalledOnce()
  localStorage.clear()
})
