import { COMMUNITY_POLICY, COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import type { CreatorGhostChallenge, Track } from '@/domain/model'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { serializeSharedTrack } from '@/infrastructure/export/trackExport'
import { button, element } from '@/ui/dom'

interface ChallengeSenderAccess {
  send(recipient: string, content: string, policyVersion: string, signal: AbortSignal): Promise<void>
  current(): boolean
}

/** The signed bytes are retained for a retry in this dialog, so a network
 * failure cannot generate a second differently signed delivery. */
export function createTrackChallengeSender(track: Track, ghost: CreatorGhostChallenge, access: ChallengeSenderAccess) {
  const abort = new AbortController()
  const form = element('form', 'name-form')
  const label = element('label', 'name-label', 'SEND TO FRIEND')
  const input = element('input', 'name-input')
  input.id = 'challenge-recipient'
  input.name = 'challenge-recipient'
  input.maxLength = 24
  input.autocomplete = 'off'
  input.placeholder = 'Exact Track Forge player name'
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
    send.disabled = busy || !consent.checked || !normalizeDisplayName(input.value) || !current()
  }
  async function submit(): Promise<void> {
    const recipient = normalizeDisplayName(input.value)
    if (busy || !recipient || !consent.checked || !current()) return
    busy = true
    refresh()
    status.textContent = 'Sending track and ghost…'
    try {
      content ??= await serializeSharedTrack(track, ghost)
      if (!current()) return
      await access.send(recipient, content, COMMUNITY_POLICY_VERSION, abort.signal)
      if (current()) status.textContent = 'Challenge sent to ' + recipient + '.'
    } catch (error) {
      if (current()) {
        console.error('Track challenge delivery failed', error)
        status.textContent = 'Could not send challenge. Check the exact player name and try again.'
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
  return { element: form, dispose: () => abort.abort() }
}
