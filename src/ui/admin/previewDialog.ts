import { element } from '@/ui/dom'
import { attachMenuGlass } from '@/ui/menu/menuGlass'
import '@/styles/modal-frame.css'
import './previewDialog.css'

/** Keep the game dialog outside the admin shell so it gets its own focus and glass surfaces. */
export function previewDialog(refresh: () => void, title = 'Season preview') {
  const dialog = element('dialog', 'season-preview')
  dialog.id = 'ui-root'
  dialog.setAttribute('aria-label', title)
  let dismissGlass: (() => void) | undefined

  let cancel = close
  function suspend() {
    cancel = close
    dismissGlass?.()
    dismissGlass = undefined
    if (dialog.open) dialog.close()
    dialog.replaceChildren()
    dialog.remove()
  }

  function close() {
    suspend()
    refresh()
  }

  dialog.addEventListener('cancel', event => {
    event.preventDefault()
    cancel()
  })

  function show(screen: HTMLElement, onCancel = close) {
    cancel = onCancel
    dismissGlass?.()
    dialog.replaceChildren(screen)
    if (!dialog.open) {
      const app = document.getElementById('app')
      if (!app) throw new Error('Missing admin shell')
      app.append(dialog)
      dialog.showModal()
    }
    dismissGlass = attachMenuGlass(dialog, screen)
    screen.querySelector<HTMLElement>('button:not(:disabled)')?.focus({ preventScroll: true })
  }

  return { show, close, suspend }
}
