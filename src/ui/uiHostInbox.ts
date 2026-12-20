import { IndexedDbChallengeReplyRepository } from '@/infrastructure/storage/indexedDbChallengeReplyRepository'
import { showSavedChallengeReplies } from '@/ui/components/savedChallengeReplyInbox'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import { createInboxModal } from '@/ui/modals/inboxModal'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { InboxAction } from '@/domain/progression/inbox'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

interface InboxOverlayOptions {
  cloud: UiRuntime['cloudProgress']
  controller: UiControllerPort
  isMounted(): boolean
  invalidateGifts(): void
  setUnread(count: number): void
  navigate(action: InboxAction): void
  close(): void
}

function canOpenFriends(account: CloudAccount | undefined): boolean {
  return Boolean(account?.inboxAllowed && account.friendsAllowed && account.accountKind !== 'guest')
}

export function createHostInboxOverlay(options: InboxOverlayOptions): { element: HTMLElement; dispose?: () => void } {
  const { cloud, controller, close } = options
  const account = cloud?.snapshot()
  const owner = account?.userId
  const epoch = cloud?.accountEpoch?.()
  if (!cloud?.inbox || !cloud.markInboxRead || !owner) {
    return { element: createModalFrame('Inbox', 'Connect your account to see messages.', close).overlay }
  }
  const list = cloud.inbox.bind(cloud)
  const read = cloud.markInboxRead.bind(cloud)
  const claimGift = cloud.claimGift?.bind(cloud)
  const downloadChallenge = cloud.downloadTrackChallenge?.bind(cloud)
  const importChallenge = controller.importInboxChallenge?.bind(controller)
  const current = () => options.isMounted() && controller.snapshot().mode === 'home' &&
    controller.snapshot().overlay.type === 'inbox' &&
    cloud.snapshot()?.userId === owner && cloud.snapshot()?.inboxAllowed === account?.inboxAllowed && cloud.accountEpoch?.() === epoch
  const modal = createInboxModal({
    list, read, current,
    showFriends: canOpenFriends(account),
    ...(cloud.gifts && claimGift ? { typedGifts: { list: cloud.gifts.bind(cloud), claim: async (key, signal) => {
      const receipt = await claimGift(key, signal)
      if (current()) options.invalidateGifts()
      return receipt
    } } } : {}),
    ...(cloud.claimInboxGift ? { claim: cloud.claimInboxGift.bind(cloud) } : {}),
    ...(downloadChallenge && importChallenge ? { openChallenge: async (id, revision, signal) => {
      const content = await downloadChallenge(id, revision, signal)
      if (current() && !signal.aborted) await importChallenge(content, owner, epoch, () => current() && !signal.aborted, id)
    } } : {}),
    ...(cloud.blockChallengeSender ? { blockChallenge: cloud.blockChallengeSender.bind(cloud) } : {}),
    ...(cloud.reportChallengeSender ? { reportChallenge: cloud.reportChallengeSender.bind(cloud) } : {}),
    ...(cloud.actOnFriend ? { resolveFriend: cloud.actOnFriend.bind(cloud) } : {}),
    changed: options.setUnread,
    navigate: options.navigate,
  }, close)
  addSavedReplies(modal.element, owner, cloud, controller, current)
  return modal
}

function addSavedReplies(element: HTMLElement, owner: string, cloud: NonNullable<UiRuntime['cloudProgress']>,
  controller: UiControllerPort, current: () => boolean): void {
  const body = element.querySelector<HTMLElement>('.modal-body')
  if (!body || !cloud.replyTrackChallenge) return
  showSavedChallengeReplies({ body, owner, cloud, current, store: new IndexedDbChallengeReplyRepository(),
    equipped: () => reactionGarageActions(controller, cloud).read().equipped })
}
