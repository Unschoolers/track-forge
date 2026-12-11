import { hasAcceptedCommunityPolicy } from '@/application/progression/communityConsent'
import type { CloudProgressPort } from '@/application/progression/cloudProgress'
import { COMMUNITY_POLICY } from '@/domain/community/publicContentPolicy'
import { element } from '@/ui/dom'

/** Shared first-use consent; the authoritative acceptance belongs to the signed-in account. */
export function createCommunityConsent(cloud: Pick<CloudProgressPort, 'snapshot'> | undefined, action: string, onChange: () => void) {
  const root = element('div', 'community-consent')
  const check = element('input', 'market-policy-check')
  check.type = 'checkbox'
  check.dataset.action = action
  const label = element('label', 'market-policy-acceptance')
  label.append(check, element('span', '', 'I accept the community rules'))
  root.append(element('p', 'modal-subtitle', COMMUNITY_POLICY), label)
  check.addEventListener('change', onChange)
  const accepted = () => hasAcceptedCommunityPolicy(cloud)
  return {
    element: root,
    allowsSubmit: () => accepted() || check.checked,
    refresh(disabled: boolean) {
      root.hidden = accepted()
      check.disabled = disabled || root.hidden
    },
  }
}
