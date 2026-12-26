import { IndexedDbChallengeReplyRepository } from '@/infrastructure/storage/indexedDbChallengeReplyRepository'
import { showSavedChallengeReplies } from '@/ui/components/savedChallengeReplyInbox'
import { reactionGarageActions } from '@/ui/components/reactionGarageActions'
import { createInboxModal } from '@/ui/modals/inboxModal'
import { createModalFrame } from '@/ui/modals/modalFrame'
import type { CloudAccount } from '@/application/progression/cloudProgress'
import type { InboxNotificationNavigation } from '@/application/appState'
import type { InboxAction } from '@/domain/progression/inbox'
import type { UiControllerPort, UiRuntime } from './uiHostPorts'

interface InboxOverlayOptions {
  notification?: InboxNotificationNavigation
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

type InboxAccess = Parameters<typeof createInboxModal>[0]
type InboxCloud = NonNullable<UiRuntime['cloudProgress']>
interface InboxSession {
  owner: string
  epoch: number | undefined
  current(): boolean
}

function notificationAccess(options: InboxOverlayOptions, session: InboxSession): Pick<InboxAccess, 'notification'> {
  const notification = options.notification
  return notification?.owner === session.owner && notification.epoch === session.epoch ? { notification } : {}
}

function giftAccess(cloud: InboxCloud, options: InboxOverlayOptions, session: InboxSession): Pick<InboxAccess, 'typedGifts' | 'claim'> {
  const claimGift = cloud.claimGift?.bind(cloud)
  return {
    ...(cloud.gifts && claimGift ? { typedGifts: { list: cloud.gifts.bind(cloud), claim: async (key, signal) => {
      const receipt = await claimGift(key, signal)
      if (session.current()) options.invalidateGifts()
      return receipt
    } } } : {}),
    ...(cloud.claimInboxGift ? { claim: cloud.claimInboxGift.bind(cloud) } : {}),
  }
}

function challengeAccess(cloud: InboxCloud, controller: UiControllerPort, session: InboxSession): Pick<InboxAccess, 'openChallenge' | 'blockChallenge' | 'reportChallenge' | 'resolveFriend'> {
  const download = cloud.downloadTrackChallenge?.bind(cloud)
  const importChallenge = controller.importInboxChallenge?.bind(controller)
  return {
    ...(download && importChallenge ? { openChallenge: async (id, revision, signal) => {
      const content = await download(id, revision, signal)
      if (session.current() && !signal.aborted) await importChallenge(content, session.owner, session.epoch, () => session.current() && !signal.aborted, id)
    } } : {}),
    ...(cloud.blockChallengeSender ? { blockChallenge: cloud.blockChallengeSender.bind(cloud) } : {}),
    ...(cloud.reportChallengeSender ? { reportChallenge: cloud.reportChallengeSender.bind(cloud) } : {}),
    ...(cloud.actOnFriend ? { resolveFriend: cloud.actOnFriend.bind(cloud) } : {}),
  }
}

export function createHostInboxOverlay(options: InboxOverlayOptions): { element: HTMLElement; dispose?: () => void } {
  const { cloud, controller, close } = options
  const account = cloud?.snapshot()
  const owner = account?.userId
  const epoch = cloud?.accountEpoch?.()
  if (!cloud?.inbox || !cloud.markInboxRead || !owner) {
    return { element: createModalFrame('Inbox', 'Connect your account to see messages.', close).overlay }
  }
  const current = () => options.isMounted() && controller.snapshot().mode === 'home' &&
    controller.snapshot().overlay.type === 'inbox' &&
    cloud.snapshot()?.userId === owner && cloud.snapshot()?.inboxAllowed === account?.inboxAllowed && cloud.accountEpoch?.() === epoch
  const session = { owner, epoch, current }
  const modal = createInboxModal({
    list: cloud.inbox.bind(cloud), read: cloud.markInboxRead.bind(cloud), current,
    ...notificationAccess(options, session),
    showFriends: canOpenFriends(account),
    ...giftAccess(cloud, options, session),
    ...challengeAccess(cloud, controller, session),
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
