// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { AppOverlay } from '@/application/appState'
import { DialogController } from '@/ui/dialogController'

function setup(markup: string) {
  const root = document.createElement('div')
  root.innerHTML = markup
  document.body.append(root)
  const controller = new DialogController()
  const overlay: AppOverlay = { type: 'cup' }
  controller.beforeRender(root, overlay)
  controller.afterRender(root, overlay, vi.fn())
  return { root, controller, cleanup: () => { controller.destroy(); root.remove() } }
}

it('focuses a safe action rather than the first text field on dialog entry', () => {
  const { root, cleanup } = setup('<section role="dialog"><input /><textarea></textarea><button>Back</button></section>')
  try {
    expect(document.activeElement).toBe(root.querySelector('button'))
    root.querySelector('input')?.focus()
    expect(document.activeElement).toBe(root.querySelector('input'))
  } finally { cleanup() }
})

it('focuses the dialog itself when all controls require explicit entry and preserves Tab navigation', () => {
  const { root, cleanup } = setup('<section role="dialog"><input /><textarea></textarea></section>')
  try {
    expect(document.activeElement).toBe(root.querySelector('[role="dialog"]'))
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(document.activeElement).toBe(root.querySelector('input'))
  } finally { cleanup() }
})

it('includes sibling notification buttons in the modal tab cycle', () => {
  const { root, cleanup } = setup(
    '<section role="dialog"><button>Resume</button></section>' +
    '<div class="toast-stack"><button>Dismiss notification</button></div>',
  )
  try {
    const [resume, dismiss] = root.querySelectorAll('button')
    expect(document.activeElement).toBe(resume)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', shiftKey: true, cancelable: true }))
    expect(document.activeElement).toBe(dismiss)
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Tab', cancelable: true }))
    expect(document.activeElement).toBe(resume)
  } finally { cleanup() }
})
