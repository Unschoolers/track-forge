import { challengeDeliveryMessage } from '@/application/progression/challengeDeliveryError'
import { COMMUNITY_POLICY, COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import type { Friend } from '@/domain/progression/friends'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, element } from '@/ui/dom'

interface ChallengeSenderAccess {
  send(recipient: string, content: string, policyVersion: string, signal: AbortSignal): Promise<void>
  list(signal: AbortSignal): Promise<readonly Friend[]>
  selectedId?: string | undefined
  current(): boolean
}

/** The signed bytes are retained for a retry in this dialog, so a network
 * failure cannot generate a second differently signed delivery. */
export function createTrackChallengeSender(track: Track, ghost: CreatorGhostChallenge, access: ChallengeSenderAccess) {
  const abort = new AbortController()
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'SEND TO FRIEND')
  const input = element('select', 'name-input')
  input.id = 'challenge-recipient'
  input.name = 'challenge-recipient'
  const placeholder = element('option', '', 'Choose an accepted friend')
  placeholder.value = ''
  input.append(placeholder)
  label.htmlFor = input.id
  const consent = element('input', 'market-policy-check')
  consent.type = 'checkbox'
  consent.dataset.action = 'challenge-accept-rules'
  const acceptance = element('label', 'market-policy-acceptance')
  acceptance.append(consent, element('span', '', 'I accept the community rules'))
  const status = element('p', 'modal-subtitle', 'Try to beat my score!')
  status.setAttribute('role', 'status')
  const send = button('Send challenge', 'challenge-send', () => { void submit() }, 'button button-primary')
  let busy = false
  let content: string | undefined
  const current = () => !abort.signal.aborted && access.current()
  function refresh(): void {
    input.disabled = consent.disabled = busy
    send.disabled = busy || !consent.checked || !input.value || !current()
  }
  async function submit(): Promise<void> {
    const recipient = input.value
    const name = input.selectedOptions[0]?.textContent ?? 'friend'
    if (busy || !recipient || !consent.checked || !current()) return
    busy = true
    refresh()
    status.textContent = 'Sending track and ghost…'
    try {
      content ??= await serializeSharedTrack(track, ghost)
      if (!current()) return
      await access.send(recipient, content, COMMUNITY_POLICY_VERSION, abort.signal)
      if (current()) status.textContent = 'Challenge sent to ' + name + '.'
    } catch (error) {
      if (current()) {
        console.error('Track challenge delivery failed', error)
        status.textContent = challengeDeliveryMessage(error)
      }
    } finally {
      busy = false
      if (current()) refresh()
    }
  }
  input.addEventListener('input', refresh)
  consent.addEventListener('change', refresh)
  form.addEventListener('submit', event => { event.preventDefault(); void submit() })
  form.append(label, input, element('p', 'modal-subtitle', COMMUNITY_POLICY), acceptance, send, status)
  refresh()
  void access.list(abort.signal).then(friends => {
    if (!current()) return
    for (const friend of friends.filter(item => item.state === 'accepted')) {
      const option = element('option', '', friend.name)
      option.value = friend.id
      input.append(option)
    }
    if (access.selectedId && Array.from(input.options).some(option => option.value === access.selectedId)) input.value = access.selectedId
    if (input.options.length === 1) status.textContent = 'Add an accepted friend in Friends first.'
    refresh()
  }).catch(error => {
    if (current()) {
      console.error('Friend selection unavailable', error)
      status.textContent = 'Unable to load friends. Reopen Share to retry.'
    }
  })
  return { element: form, dispose: () => abort.abort() }
}
