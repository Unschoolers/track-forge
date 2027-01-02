import { createUiSurface, element } from '@/ui/dom'
import { adminDialogs, reviewButton } from './adminDialog'
import './studioRecovery.css'

const prefix = 'wheeligans:studio:v1:'
export const signoutKey = 'wheeligans:admin:signout'
let session: { scope: string; generation: string | null } | undefined
type Studio = 'cup' | 'season' | 'shop' | 'racer' | 'personality'

export function bindStudioOwner(scope?: string) {
  session = undefined
  if (!scope || !/^[a-f0-9]{64}$/.test(scope)) return
  try { session = { scope, generation: localStorage.getItem(signoutKey) } }
  catch { session = undefined }
}

export function clearStudioDevice(): boolean {
  session = undefined
  try {
    for (let index = localStorage.length - 1; index >= 0; index--) {
      const key = localStorage.key(index)
      if (key?.startsWith(prefix)) localStorage.removeItem(key)
    }
    localStorage.setItem(signoutKey, crypto.randomUUID())
    return true
  } catch { return false }
}

function readCopy(key: string) {
  const raw = localStorage.getItem(key)
  if (!raw) return
  const row: unknown = JSON.parse(raw)
  if (!row || typeof row !== 'object' || !('saved' in row) || !('draft' in row) ||
    typeof row.saved !== 'number' || !Number.isSafeInteger(row.saved)) throw new Error('Invalid local copy.')
  return { raw, saved: row.saved, draft: row.draft }
}

/** Editors pass only their own editable fields, never a request, form, or session object. */
export function studioRecovery(studio: Studio, id = 'new') {
  const owner = session
  const key = `${prefix}${owner?.scope}:${studio}:${id}`
  const notice = createUiSurface('section', 'admin-recovery', 'dense')
  const message = element('p')
  message.setAttribute('role', 'status')
  const actions = element('div', 'admin-actions')
  notice.append(message, actions)
  notice.hidden = true
  let pending = false
  let last: string | null = null
  function warn(text: string) {
    notice.hidden = false
    message.textContent = text
  }
  function write(draft?: unknown) {
    if (!owner || session !== owner) return
    try {
      if (localStorage.getItem(signoutKey) !== owner.generation) return
      if (localStorage.getItem(key) !== last) {
        warn('Another tab changed this draft. Reopen the editor before saving a device copy.')
        return
      }
      const raw = draft === undefined ? null : JSON.stringify({ draft, saved: Date.now() })
      if (raw === null) localStorage.removeItem(key)
      else localStorage.setItem(key, raw)
      last = raw
      notice.hidden = true
      pending = false
      actions.replaceChildren()
    } catch { warn('Browser storage unavailable. Save your work before leaving.') }
  }
  function offer(restore: (value: unknown) => boolean | Promise<boolean>) {
    if (!owner || session !== owner) return
    try {
      const copy = readCopy(key)
      if (!copy) return
      last = copy.raw
      pending = true
      warn(`Unpublished device copy · ${new Date(copy.saved).toLocaleString()}`)
      const restoreButton = reviewButton('Restore draft', 'admin-restore-copy', async () => {
        if (session !== owner || !pending) return
        actions.inert = true
        try {
          if (localStorage.getItem(signoutKey) !== owner.generation) return
          if (localStorage.getItem(key) !== copy.raw || !await restore(copy.draft))
            return warn('This copy no longer matches the editor. Check the live version before discarding it.')
          pending = false
          notice.hidden = true
        } catch { warn('Cannot restore this copy. Check your draft and try again.') }
        finally { actions.inert = false }
      }, 'tf-menu-action tf-menu-action--primary')
      actions.replaceChildren(restoreButton, reviewButton('Discard', 'admin-discard-copy', async () => {
        if (await adminDialogs.confirm('Remove this unpublished copy from your device?', 'Discard copy')) write()
      }, 'tf-menu-action'))
    } catch { warn('Cannot read the device copy. Save your work before leaving.') }
  }
  return { notice, offer, active: () => !!owner && session === owner && !pending, save(value: unknown) { if (!pending) write(value) }, clear() { if (!pending) write() } }
}
