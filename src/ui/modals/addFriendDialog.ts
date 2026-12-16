import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { createRacerPortrait } from '@/ui/components/racerPortrait'
import { createSocialIcon } from '@/ui/components/socialIcon'
import { button, element } from '@/ui/dom'
import { createModalFrame } from './modalFrame'

interface AddFriendAccess {
  parentSignal: AbortSignal
  find(name: string, signal: AbortSignal): Promise<string>
  request(name: string, signal: AbortSignal): Promise<void>
  current(): boolean
  failure(error: unknown, lookup: boolean): string
  sent(name: string): void
}

function createForm(close: () => void, find: () => void, send: () => void, reset: () => void) {
  const frame = createModalFrame('Add a friend', '', close, 'add-friend-modal', 'dismiss')
  frame.header.prepend(createSocialIcon('add'))
  const form = element('form', 'friends-search')
  const input = element('input', 'name-input')
  input.id = 'friend-search-name'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.autocapitalize = 'none'
  input.spellcheck = false
  input.enterKeyHint = 'search'
  input.placeholder = 'Enter a racer’s name'
  const label = element('label', 'name-label', 'Exact player name')
  label.htmlFor = input.id
  const field = element('div', 'friend-field')
  field.append(label, input)
  const result = element('div', 'friend-match')
  const change = button('Change', 'friends-change', () => {
    reset()
    input.focus()
    input.select()
  })
  const status = element('p', 'modal-subtitle')
  status.setAttribute('role', 'status')
  const search = button('Find player', 'friends-find', find, 'button button-primary')
  const request = button('Send friend request', 'friends-request', send, 'button button-primary')
  form.append(field, result, status, search, request)
  frame.body.append(form)
  form.addEventListener('submit', event => { event.preventDefault(); if (!search.hidden) find() })
  return { overlay: frame.overlay, input, field, status, result, change, search, request }
}

export function openAddFriendDialog(parent: HTMLElement, opener: HTMLButtonElement, access: AddFriendAccess) {
  const controller = new AbortController()
  const { signal } = controller
  access.parentSignal.addEventListener('abort', () => controller.abort(), { once: true, signal })
  const current = () => !signal.aborted && access.current()
  const card = parent.querySelector<HTMLElement>('.modal-card')
  const { overlay, input, field, status, result, change, search, request } = createForm(close, () => void run(false), () => void run(true), reset)
  let found: string | undefined
  let busy = false
  function refresh() {
    input.disabled = busy
    field.hidden = search.hidden = Boolean(found)
    change.disabled = busy
    search.disabled = busy || !normalizeDisplayName(input.value)
    request.hidden = result.hidden = !found
    request.disabled = busy || !found
  }
  function close() {
    controller.abort()
    overlay.remove()
    if (card) card.inert = false
    if (access.current()) opener.focus({ preventScroll: true })
  }
  async function sendRequest(name: string) {
    await access.request(name, signal)
    if (!current()) return
    close()
    access.sent(name)
  }
  async function lookup(name: string) {
    const match = await access.find(name, signal)
    if (!current()) return
    found = match
    input.value = match
    result.replaceChildren(createRacerPortrait(match), element('strong', '', match), change)
    status.classList.add('friend-announcement')
    status.textContent = `Found ${match}. Send a friend request?`
  }
  async function run(sending: boolean) {
    const name = sending ? found : normalizeDisplayName(input.value)
    if (!current() || busy || !name) return
    busy = true
    refresh()
    status.classList.remove('friend-announcement')
    status.textContent = sending ? 'Sending request…' : 'Finding player…'
    try {
      if (sending) await sendRequest(name)
      else await lookup(name)
    } catch (error) {
      if (!current()) return
      console.error('Friend lookup or request failed', error)
      status.textContent = access.failure(error, !sending)
    } finally {
      busy = false
      if (current()) {
        refresh()
        if (!sending && found) change.focus({ preventScroll: true })
      }
    }
  }
  function reset() {
    found = undefined
    result.replaceChildren()
    status.classList.remove('friend-announcement')
    status.textContent = input.value.trim() && !normalizeDisplayName(input.value)
      ? 'Use 2–24 characters, starting with a letter or number.' : ''
    refresh()
  }
  input.addEventListener('input', reset)
  bindDismissal(overlay, signal, close)
  refresh()
  if (card) card.inert = true
  parent.prepend(overlay)
  overlay.querySelector<HTMLButtonElement>('[data-action="close-dialog"]')?.focus({ preventScroll: true })
  return signal
}

function bindDismissal(overlay: HTMLElement, signal: AbortSignal, close: () => void) {
  overlay.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return
    event.stopPropagation()
    event.preventDefault()
    close()
  })
  window.addEventListener('trackforge:android-back', event => {
    event.preventDefault()
    event.stopImmediatePropagation()
    close()
  }, { signal, capture: true })
}
