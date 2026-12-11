// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import { COMMUNITY_POLICY_VERSION } from '@/domain/community/publicContentPolicy'
import { createCommunityConsent } from '@/ui/components/communityConsent'
import { createGhostReplyControls } from '@/ui/components/ghostChallengeReply'

it('shows first-use rules but hides them for the same accepted player across sharing surfaces', () => {
  let account: CloudAccount = { userId: 'one', progress: null }
  const cloud = { snapshot: () => account }
  const change = vi.fn()
  const first = createCommunityConsent(cloud, 'challenge-accept-rules', change)
  document.body.replaceChildren(first.element)
  first.refresh(false)
  expect(first.element.hidden).toBe(false)
  expect(first.allowsSubmit()).toBe(false)
  first.element.querySelector('input')?.click()
  expect(change).toHaveBeenCalledOnce()
  expect(first.allowsSubmit()).toBe(true)
  account = { ...account, acceptedCommunityPolicyVersion: COMMUNITY_POLICY_VERSION }
  first.refresh(false)
  expect(first.element.hidden).toBe(true)
  const second = createCommunityConsent(cloud, 'publication-accept-rules', change)
  second.refresh(false)
  expect(second.element.hidden).toBe(true)
  expect(second.allowsSubmit()).toBe(true)
  account = { userId: 'two', progress: null, acceptedCommunityPolicyVersion: 'obsolete' }
  const third = createCommunityConsent(cloud, 'publication-accept-rules', change)
  third.refresh(false)
  expect(third.element.hidden).toBe(false)
  expect(third.allowsSubmit()).toBe(false)
})

it('hides remembered rules on ghost replies without removing the required reaction', () => {
  const controls = createGhostReplyControls({
    reaction: undefined, status: 'ready', policyAccepted: () => true, send: vi.fn(async () => {}),
  }, vi.fn())
  expect(controls.rules.hidden).toBe(true)
  expect(controls.status.textContent).not.toContain('community rules')
  expect(controls.send.disabled).toBe(true)
  controls.reactions.querySelector('button')?.click()
  expect(controls.send.disabled).toBe(false)
})
