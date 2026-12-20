import { relationshipId, type Friend } from '@/domain/progression/friends'
import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { button, createUiSurface, element } from '@/ui/dom'

export const cupRivalLabels = {
  nearest: 'Nearest faster racer',
  personal: 'Personal best',
  friend: 'Friend',
  leader: 'World leader',
} satisfies Record<VerifiedCupRival['kind'], string>

function option(label: string, value: string): HTMLOptionElement {
  const node = element('option', '', label)
  node.value = value
  return node
}

function rivalPickerFields() {
  const panel = createUiSurface('section', 'cup-rival-panel')
  const mode = element('select', 'cup-rival-select')
  mode.dataset.action = 'cup-rival-mode'
  mode.setAttribute('aria-label', 'Cup rival ghost')
  mode.append(...Object.entries(cupRivalLabels).map(([kind, label]) => option(label, kind)))
  const friend = element('select', 'cup-rival-select')
  friend.dataset.action = 'cup-rival-friend'
  friend.setAttribute('aria-label', 'Select a friend')
  friend.hidden = true
  const status = element('p', 'cup-format-note')
  status.setAttribute('role', 'status')
  status.hidden = true
  panel.append(element('h3', 'cup-lineup-heading', 'Rival ghost'), mode, friend, status)
  return { panel, mode, friend, status }
}

export function createVerifiedCupRivalPicker(label: string, action: string,
  start: (rival: VerifiedCupRival) => void, listFriends: (() => Promise<readonly Friend[]>) | undefined) {
  const { panel, mode, friend, status } = rivalPickerFields()
  let accepted: readonly Friend[] | undefined
  let loading = false
  const chosen = (): VerifiedCupRival | undefined => {
    switch (mode.value) {
      case 'nearest': case 'personal': case 'leader': return { kind: mode.value }
      case 'friend': return friend.value ? { kind: 'friend', friendId: friend.value } : undefined
      default: return undefined
    }
  }
  const submit = button(label, action, () => {
    const rival = chosen()
    if (rival) start(rival)
  }, 'button button-primary')
  const retry = button('Retry friends', 'retry-cup-rival-friends', () => { void loadFriends() }, 'tf-menu-action')
  retry.hidden = true
  panel.append(retry)
  function refresh() {
    const selectingFriend = mode.value === 'friend'
    status.hidden = !selectingFriend || !status.textContent
    retry.hidden = !selectingFriend || !listFriends || loading || accepted !== undefined
    friend.hidden = !selectingFriend || !accepted?.length
    submit.disabled = chosen() === undefined
  }
  async function loadFriends(): Promise<void> {
    if (loading || accepted) return
    if (!listFriends) { status.textContent = 'Friends are unavailable.'; refresh(); return }
    loading = true
    status.textContent = 'Loading friends…'
    refresh()
    try {
      accepted = (await listFriends()).filter(item => item.state === 'accepted' && relationshipId(item.id))
      friend.replaceChildren(option('Select a friend', ''), ...accepted.map(item => option(item.name, item.id)))
      status.textContent = accepted.length ? '' : 'No accepted friends yet.'
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not load friends.'
    } finally {
      loading = false
      refresh()
    }
  }
  mode.addEventListener('change', () => {
    refresh()
    if (mode.value === 'friend') void loadFriends()
  })
  friend.addEventListener('change', refresh)
  return { panel, submit }
}
