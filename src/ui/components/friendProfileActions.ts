import type { Friend } from '@/domain/progression/friends'
import { button, createUiSurface, element } from '@/ui/dom'
import { createRacerPortrait } from './racerPortrait'

export function createFriendProfileActions(friend: Friend, onOpen: () => void) {
  const panel = createUiSurface('div', 'friends-profile-actions', 'dense')
  panel.id = `friend-profile-${friend.id}`
  panel.hidden = true
  const status = element('p', 'friends-profile-status')
  status.setAttribute('role', 'status')
  const fallback = element('input', 'friends-profile-fallback')
  fallback.readOnly = true
  fallback.hidden = true
  let generation = 0

  function close() {
    generation++
    panel.hidden = true
    toggle.setAttribute('aria-expanded', 'false')
    status.textContent = ''
    fallback.hidden = true
    fallback.value = ''
  }

  async function copy(value: string, label: string) {
    const current = ++generation
    status.textContent = ''
    fallback.hidden = true
    try {
      if (!navigator.clipboard) throw new Error('Clipboard unavailable')
      await navigator.clipboard.writeText(value)
      if (current === generation && panel.isConnected) status.textContent = `${label} copied.`
    } catch {
      if (current !== generation || !panel.isConnected) return
      status.textContent = `Could not copy ${label.toLowerCase()}. Select and copy it manually.`
      fallback.setAttribute('aria-label', label)
      fallback.value = value
      fallback.hidden = false
      fallback.focus()
      fallback.select()
    }
  }

  const toggle = button('', `friend-profile-${friend.id}`, () => {
    if (!panel.hidden) { close(); return }
    onOpen()
    panel.hidden = false
    toggle.setAttribute('aria-expanded', 'true')
  }, 'button friends-profile-toggle')
  toggle.setAttribute('aria-label', `Profile for ${friend.name}`)
  toggle.setAttribute('aria-controls', panel.id)
  toggle.setAttribute('aria-expanded', 'false')
  toggle.append(createRacerPortrait(friend.name, friend.avatar))
  const name = button('Copy name', `friend-copy-name-${friend.id}`, () => void copy(friend.name, 'Name'))
  const reference = friend.playerReference
  const id = button('Copy player ID', `friend-copy-id-${friend.id}`, () => {
    if (reference) void copy(reference, 'Player ID')
  })
  id.disabled = !reference
  if (!reference) id.dataset.unavailable = 'true'
  panel.append(element('p', 'friends-profile-name', friend.name),
    element('p', 'friends-profile-id', reference ?? 'Player ID unavailable'), name, id, status, fallback)
  function handleProfileEscape(event: KeyboardEvent) {
    if (event.key !== 'Escape' || panel.hidden) return
    event.stopPropagation()
    event.preventDefault()
    close()
    toggle.focus()
  }
  panel.addEventListener('keydown', handleProfileEscape)
  toggle.addEventListener('keydown', handleProfileEscape)
  return { toggle, panel, close }
}
