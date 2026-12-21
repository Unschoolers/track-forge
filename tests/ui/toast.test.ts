// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { ToastNotifications, TOAST_DURATION_MS } from '@/ui/toast'

it('dismisses by button without propagating gameplay pointer events', () => {
  vi.useFakeTimers()
  const notices = new ToastNotifications()
  const pointer = vi.fn()
  notices.stack.addEventListener('pointerdown', pointer)
  const toast = notices.show('Race saved.')
  const action = toast.querySelector('button')
  try {
    expect(action?.getAttribute('aria-label')).toBe('Dismiss notification: Race saved.')
    expect(action?.type).toBe('button')
    action?.dispatchEvent(new Event('pointerdown', { bubbles: true }))
    expect(pointer).not.toHaveBeenCalled()
    action?.click()
    expect(notices.stack.children).toHaveLength(0)
    expect(vi.getTimerCount()).toBe(0)
  } finally { notices.clear(); vi.useRealTimers() }
})

it('expires each notification independently and cancels timers on cleanup', () => {
  vi.useFakeTimers()
  const notices = new ToastNotifications()
  try {
    const first = notices.show('First')
    vi.advanceTimersByTime(4000)
    const second = notices.showQuest(2)
    vi.advanceTimersByTime(TOAST_DURATION_MS - 4000)
    expect(first.parentElement).toBeNull()
    expect(second.parentElement).toBe(notices.stack)
    vi.advanceTimersByTime(4000)
    expect(second.parentElement).toBeNull()
    notices.show('Pending')
    notices.clear()
    expect(vi.getTimerCount()).toBe(0)
    expect(notices.stack.children).toHaveLength(0)
  } finally { notices.clear(); vi.useRealTimers() }
})
