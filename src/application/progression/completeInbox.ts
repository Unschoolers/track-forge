import type { InboxMessage, InboxPage } from '@/domain/progression/inbox'
import type { PaintTransaction } from '@/domain/progression/paintTransaction'

interface InboxCompletionAccess {
  list(before: string | undefined, signal: AbortSignal): Promise<InboxPage>
  read(id: string, signal: AbortSignal): Promise<void>
  claim?(id: string, signal: AbortSignal): Promise<PaintTransaction | undefined>
  claimed?(transaction: PaintTransaction | undefined): void
  current(): boolean
}

export function hasUnclaimedGift(message: InboxMessage): boolean {
  const event = message.event
  return event.kind === 'admin-announcement' && event.sprayCans > 0 && !event.claimed
}

/** Process every retained page, including read messages with pending gifts.
 * Existing server receipt and read-state mutations are idempotent; never
 * synthesize a reward or acknowledge an unclaimed gift on failure. */
export async function completeInbox(access: InboxCompletionAccess, signal: AbortSignal): Promise<void> {
  const checkCurrent = () => {
    signal.throwIfAborted()
    if (!access.current()) throw new Error('Inbox account or screen changed.')
  }
  let before: string | undefined
  do {
    checkCurrent()
    const page = await access.list(before, signal)
    checkCurrent()
    if (page.nextBefore && before && page.nextBefore >= before) throw new Error('Inbox pagination did not advance.')
    for (const message of page.items) {
      await completeMessage(access, message, signal, checkCurrent)
    }
    before = page.nextBefore
  } while (before)
}

async function completeMessage(
  access: InboxCompletionAccess,
  message: InboxMessage,
  signal: AbortSignal,
  checkCurrent: () => void,
): Promise<void> {
  checkCurrent()
  if (hasUnclaimedGift(message)) {
    if (!access.claim) throw new Error('Gift claiming is unavailable.')
    const transaction = await access.claim(message.id, signal)
    checkCurrent()
    access.claimed?.(transaction)
  }
  if (message.readAt === null) {
    await access.read(message.id, signal)
    checkCurrent()
  }
}
