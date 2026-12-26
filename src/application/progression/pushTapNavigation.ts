import type { AppCommand } from '../appState'
import { activeWeeklyCup } from '../race/weeklyCupMenuCache'
import type { CloudAccount, CloudProgressPort } from './cloudProgress'
import { isForgeActive } from '@/domain/progression/forgePass'
import { winterSeason } from '@/domain/progression/seasonDefinition'
import { decodePushNotificationTap, type PushNotificationTap } from '@/domain/notifications/pushNotificationTap'

type TapCloud = Pick<CloudProgressPort, 'snapshot' | 'accountEpoch' | 'currentWeeklyCupConfiguration' | 'refresh'>
type TapPorts = {
  readonly cloud: TapCloud | undefined
  ready(): boolean
  dispatch(command: AppCommand): void
  refreshInbox(): void
}

const inbox: AppCommand = { type: 'open-inbox' }

function activeSeason(account: CloudAccount, id: string): boolean {
  const season = account.currentSeason ?? winterSeason
  return season.id === id && isForgeActive(Date.now(), season)
}

function socialDestination(tap: PushNotificationTap, account: CloudAccount, cloud: TapCloud, kind: 'track-challenge' | 'friend-request', id: string): AppCommand {
  const allowed = kind === 'track-challenge' ? account.trackChallengesAllowed : account.friendsAllowed
  if (!tap.recipientId || !allowed) return inbox
  return { type: 'open-inbox', notification: { kind, id, owner: account.userId, epoch: cloud.accountEpoch?.() } }
}

async function seasonDestination(account: CloudAccount, cloud: TapCloud, id: string, signal: AbortSignal): Promise<AppCommand> {
  if (account.accountKind !== 'registered') return inbox
  const latest = activeSeason(account, id) ? account : await cloud.refresh(signal, false)
  return activeSeason(latest, id) ? { type: 'open-forge-pass' } : inbox
}

async function destination(tap: PushNotificationTap, cloud: TapCloud, account: CloudAccount, signal: AbortSignal): Promise<AppCommand> {
  const id = tap.targetId
  if (!id) return inbox
  switch (tap.type) {
    case 'challenge.received':
      return socialDestination(tap, account, cloud, 'track-challenge', id)
    case 'friend_request.received':
      return socialDestination(tap, account, cloud, 'friend-request', id)
    case 'cup.started':
    case 'cup.ending': {
      const cup = await cloud.currentWeeklyCupConfiguration?.(signal)
      return cup?.snapshot.week === Number(id) && activeWeeklyCup(cup, Date.now())
        ? { type: 'open-cup', view: 'weekly' } : inbox
    }
    case 'season.started':
      return seasonDestination(account, cloud, id, signal)
    default: return inbox
  }
}

/** Keep the latest explicit tap until authentication and idle Home are ready.
 * Never navigate from a race, editor, mutation or a different account. */
export class PushTapNavigation {
  private pending: PushNotificationTap | undefined
  private running: AbortController | undefined

  constructor(private readonly ports: TapPorts) {}

  get hasPending(): boolean { return this.pending !== undefined }

  receive(value: unknown): boolean {
    const tap = decodePushNotificationTap(value)
    if (!tap) return false
    this.running?.abort()
    this.pending = tap
    this.ports.refreshInbox()
    this.flush()
    return true
  }

  flush(): void {
    const { cloud } = this.ports
    const account = cloud?.snapshot()
    const tap = this.pending
    if (!tap || !cloud || !account || account.authOnly || account.rehearsal || !this.ports.ready()) {
      this.running?.abort()
      return
    }
    if (tap.recipientId && tap.recipientId !== account.userId) {
      this.pending = undefined
      this.running?.abort()
      return
    }
    if (this.running) return
    const request = new AbortController()
    this.running = request
    const epoch = cloud.accountEpoch?.()
    void this.navigate(tap, cloud, account, epoch, request)
  }

  destroy(): void {
    this.pending = undefined
    this.running?.abort()
  }

  private async navigate(tap: PushNotificationTap, cloud: TapCloud, account: CloudAccount, epoch: number | undefined, request: AbortController): Promise<void> {
    let command = inbox
    try {
      command = await destination(tap, cloud, account, request.signal)
    } catch {
      if (!request.signal.aborted) console.warn('Notification destination unavailable.')
    } finally {
      this.running = undefined
    }
    if (this.pending !== tap) { this.flush(); return }
    if (cloud.snapshot()?.userId !== account.userId || cloud.accountEpoch?.() !== epoch) {
      this.pending = undefined
      return
    }
    if (request.signal.aborted || !this.ports.ready()) { this.flush(); return }
    this.pending = undefined
    this.ports.dispatch(command)
  }
}
