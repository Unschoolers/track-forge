import type { CupRivalChoice } from '@/application/appState'
import { relationshipId, type Friend } from '@/domain/progression/friends'
import { DEFAULT_VERIFIED_CUP_RIVAL, type VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { button, createUiSurface, element } from '@/ui/dom'

export const cupRivalLabels = {
  nearest: 'Nearest faster racer',
  personal: 'Personal best',
  friend: 'Friend',
  leader: 'World leader',
} satisfies Record<VerifiedCupRival['kind'], string>

type RivalMode = VerifiedCupRival['kind']
type ListFriends = (() => Promise<readonly Friend[]>) | undefined

function createFriendChoices(listFriends: ListFriends, select: (friend: Friend) => void) {
  const panel = element('div', 'cup-rival-choices')
  panel.hidden = true
  const list = element('div', 'cup-rival-choices')
  const status = element('p', 'cup-format-note')
  status.setAttribute('role', 'status')
  const retry = button('Retry friends', 'retry-cup-rival-friends', () => { void load() }, 'tf-menu-action')
  retry.hidden = true
  panel.append(list, status, retry)
  let accepted: readonly Friend[] | undefined
  let loading = false

  function render(items: readonly Friend[]) {
    list.replaceChildren(...items.map(friend =>
      button(friend.name, `cup-rival-friend-${friend.id}`, () => select(friend), 'tf-menu-action')))
    status.textContent = items.length ? '' : 'No accepted friends yet.'
    status.hidden = Boolean(items.length)
  }

  async function load(): Promise<void> {
    if (loading) return
    if (accepted) { render(accepted); return }
    if (!listFriends) { status.textContent = 'Friends are unavailable.'; status.hidden = false; return }
    loading = true
    status.textContent = 'Loading friends…'
    status.hidden = false
    retry.hidden = true
    try {
      accepted = (await listFriends()).filter(item => item.state === 'accepted' && relationshipId(item.id))
      render(accepted)
    } catch (error) {
      status.textContent = error instanceof Error ? error.message : 'Could not load friends.'
      status.hidden = false
      retry.hidden = false
    } finally {
      loading = false
    }
  }

  return {
    panel,
    open() { panel.hidden = false; void load() },
    close() { panel.hidden = true },
  }
}

export function createVerifiedCupRivalPicker(label: string, action: string,
  start: (choice: CupRivalChoice) => void, options: {
    listFriends: ListFriends
    onSelect: ((choice: CupRivalChoice) => void) | undefined
    initial: CupRivalChoice | undefined
  }) {
  let selected: CupRivalChoice = options.initial ?? { rival: DEFAULT_VERIFIED_CUP_RIVAL, rivalName: cupRivalLabels[DEFAULT_VERIFIED_CUP_RIVAL.kind] }
  const panel = createUiSurface('section', 'cup-rival-panel')
  const current = element('strong', 'cup-rival-current', selected.rivalName)
  const row = element('div', 'cup-rival-row')
  const choices = element('div', 'cup-rival-choices')
  choices.id = 'cup-rival-choices'
  choices.hidden = true
  const submit = button(label, action, () => start(selected), 'button button-primary')
  const change = button('Change', 'change-cup-rival', () => showChoices(choices.hidden === true), 'tf-menu-action')
  change.setAttribute('aria-controls', choices.id)
  change.setAttribute('aria-expanded', 'false')
  const friends = createFriendChoices(options.listFriends, friend =>
    selectRival({ kind: 'friend', friendId: friend.id }, friend.name))
  choices.append(...(Object.keys(cupRivalLabels) as RivalMode[]).map(kind =>
    button(cupRivalLabels[kind], `cup-rival-${kind}`, () => chooseMode(kind), 'tf-menu-action')), friends.panel)
  row.append(element('h3', 'cup-lineup-heading', 'Rival ghost'), current, change)
  panel.append(row, choices)

  function showChoices(open: boolean) {
    choices.hidden = !open
    change.setAttribute('aria-expanded', String(open))
    change.textContent = open ? 'Cancel' : 'Change'
    friends.close()
    submit.disabled = false
  }

  function selectRival(rival: VerifiedCupRival, name = cupRivalLabels[rival.kind]) {
    selected = { rival, rivalName: name }
    current.textContent = name
    options.onSelect?.(selected)
    showChoices(false)
    change.focus()
  }

  function chooseMode(kind: RivalMode) {
    if (kind === 'friend') {
      submit.disabled = true
      friends.open()
      return
    }
    selectRival({ kind })
  }

  return { panel, submit }
}
