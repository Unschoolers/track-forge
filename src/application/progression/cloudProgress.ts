import { createSoloDriftClient } from './soloDriftTransport'
import { GAME_NAME } from '@/domain/gameBrand'
import { syncDialogue } from './cloudDialogue'
import { EventBus } from '@/application/eventBus'
import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { decodeAccountChoiceComparison, type AccountChoice, type AccountChoiceComparison } from '@/domain/progression/accountChoice'
import { readCareerFinishRejection } from './careerFinishRecovery'
import { readVehicleSkinCatalog } from './cloudVehicleSkins'
import type { GiftHistoryPage } from '@/domain/progression/giftWire'
import { decodeProgressionHistory, type ProgressionHistory } from '@/domain/progression/progressionHistory'
import { decodeCareerRaceId, decodeCareerReceipt, type CareerRaceStart, type CareerRaceFinish } from './driverRaceTransport'
import type { RankedRaceRequest, RankedRaceTicket, RankedRaceReceipt } from './rankedRaceTransport'
import { CloudMarketplaceClient } from './cloudMarketplaceClient'
import { CloudRankedClient } from './cloudRankedClient'
import { CloudCupClient } from './cloudCupClient'
import { CloudStorageClient } from './cloudStorageClient'
import { CloudSocialClient } from './cloudSocialClient'
import type { KeyValueStore } from '@/application/ports/storage'
import { createBillingClient, type BillingClient, type PaymentPlatform } from './cloudBilling'
import { CloudShopClient, type ShopClient } from './shopClient'
import { SHOP_PROTOCOL_HEADER, SHOP_PROTOCOL_VERSION } from '@/domain/progression/shopProtocol'
import type { CloudAccountAccess } from './cloudAccountAccess'
import type { DrivingMinute, DrivingOwner } from './drivingTimeRecorder'
import { rehearsalPath, type SeasonRehearsal } from './cloudRehearsal'
import type { ReplayControl } from '@/domain/race/replayContract'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import type { InboxPage } from '@/domain/progression/inbox'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import { COMMUNITY_POLICY_VERSION, type BlockedCreator, type CommunityReportKind, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyLeaderGhost, WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { decodeRewardIntegrity, type RewardIntegrity, type WeeklyRewardSubmission } from '@/domain/progression/rewards'
import type { CarId, DifficultyId } from '@/domain/model'
import type { CupBoard, CupEntryModeration, CupRankResponse, CupSubmission, SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import { credentialExpiry, abortableCredential, emailAuthentication } from './cloudCredentialSupport'
import { SessionUnavailable } from './deviceSession'
import { isChallengeRoute, readChallengeRejection } from './challengeDeliveryError'
import { backgroundCapablePath, isLiveEventRoute, preserveProtocolError, accountFailureDetail, exposesDomainError } from './cloudProgressRequestPolicy'
import { CloudHttpError, CloudHttpTransport, type CloudHttpOptions } from './cloudHttp'
import { createCloudPushPreferences, type CloudPushPreferences } from './cloudPushNotifications'
import type { PushNotificationDevice } from './pushNotificationPreferences'
import { decodePaintHistory, type PaintHistoryPage, type PaintTransaction } from '@/domain/progression/paintTransaction'
import { announcementId } from '@/domain/progression/inbox'
import type { DialogueMemory } from '@/domain/dialogue/memory.js'
import type { LiveEventProgress } from '@/domain/progression/liveChallenge'
import { isPaintConversionBatchCount, PAINT_CONVERSION_COST, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import type { QuestClaim, QuestLedger } from '@/domain/progression/quests'
import type { CloudAccount, CupBoardContext, PlayerAuthenticationPort, RememberedCloudAccount, CloudTrackRevision, CloudTrackPage, PublicTrackVote, PublicTrackSort, PublicTrackListing, PublicTrackFilters, PublicTrackPage, DownloadedPublicTrack, CasualActivity, PersonalSyncKind, PersonalSyncItem, PersonalSyncPage, PersonalSyncWrite, CloudConnectionDiagnostics, CloudProgressPort, GiftClaimResult, ReceivedReplayReference, LiveEventClaim } from './cloudProgressWire'
import { buildCloudAccount, decodeAccountResponse, object, decodeLiveEventList, decodeLiveEventClaim } from './cloudProgressWire'

export type { VehicleSkinCatalogItem, CloudProgress, CloudAccount, CupBoardContext, CupMutationAction, CupMutationAcknowledgement, CupMutationResult, PlayerAuthenticationPort, RememberedCloudAccount, CloudTrackRevision, CloudTrackPage, PublicTrackVote, PublicTrackSort, PublicTrackListing, PublicTrackFilters, PublicTrackPage, DownloadedPublicTrack, CasualActivity, PersonalSyncKind, PersonalSyncItem, PersonalSyncPage, CloudSyncProgress, CloudSyncInfo, CloudConnectionDiagnostics, CloudProgressPort, GiftClaimResult, LiveEventClaim } from './cloudProgressWire'
export { decodeCupMutationAcknowledgement, isCupMutationAcknowledgement, decodeLiveEventList, decodeLiveEventProgress, personalHash } from './cloudProgressWire'

const INVENTORY_FRESH_MS = 5 * 60_000

class ExpiredCredential extends Error {}
class TemporaryAccountFailure extends Error {}
function requireCloudHttps(baseUrl: string): void {
  const url = new URL(baseUrl)
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
    throw new Error('Cloud progression requires HTTPS.')
  }
}

/** The token is memory-only. A sign-out/account switch invalidates all in-flight responses. */
export class CloudProgressClient implements CloudProgressPort {
  readonly billing: BillingClient | undefined
  readonly shop?: ShopClient
  get emailOnly(): boolean { return this.identity.emailOnly === true }
  private token: string | undefined
  private credentialExpiresAt: number | null = null
  private lastCredentialMs: number | null = null
  private lastInventoryReadMs: number | null = null
  private lastInventoryReadAt: number | null = null
  private lastAccountFailure: CloudConnectionDiagnostics['lastAccountFailure']
  private generation = 0
  private accountAbort = new AbortController()
  private readonly transport: CloudHttpTransport
  private userId: string | undefined
  private account: CloudAccount | undefined
  private sequence = 0
  private acceptedSequence = 0
  private readonly rehearsalEvents = new EventBus<void>()
  private rehearsalTimer: ReturnType<typeof setTimeout> | undefined
  private liveRefreshRequired = false
  private guestOperation = false
  private linkingToken: string | undefined
  private restoring: Promise<CloudAccount | undefined> | undefined
  private signingOut: Promise<void> | undefined
  private automaticRestoreBlocked: string | undefined
  private credentialRequest: { owner?: string; promise: Promise<string> } | undefined
  private readonly accountAccess: CloudAccountAccess = {
    request: (path, init, decode, signal) => this.accountRequest(path, init, decode, signal),
    owner: () => this.account?.userId,
    epoch: () => this.generation,
  }
  readonly soloDrift = createSoloDriftClient(this.accountAccess.request)
  private readonly marketplace = new CloudMarketplaceClient(this.accountAccess)
  private readonly ranked = new CloudRankedClient(this.accountAccess)
  private readonly cup = new CloudCupClient(this.accountAccess.request)
  private readonly social = new CloudSocialClient(this.accountAccess.request, () => this.account)
  private readonly storageClient = new CloudStorageClient(this.accountAccess.request,
    () => this.account?.trackBackupsAllowed === true, () => this.account?.personalRecordsAllowed === true)
  private readonly mode: boolean | 'discover'
  private readonly remembered: RememberedCloudAccount | undefined
  readonly pushNotifications?: CloudPushPreferences

  constructor(baseUrl: string, private readonly identity: PlayerAuthenticationPort,
    fetcher: typeof fetch = fetch, { mode = false, remembered, httpOptions, shopStorage, pushDevice, payments }: {
      payments?: PaymentPlatform
      mode?: (boolean | 'discover') | undefined
      remembered?: RememberedCloudAccount | undefined
      httpOptions?: CloudHttpOptions | undefined
      shopStorage?: KeyValueStore
      pushDevice?: PushNotificationDevice | undefined
    } = {}) {
    if (identity.hasGuestRecovery) this.hasGuestRecovery = identity.hasGuestRecovery.bind(identity)
    const forgetGuest = identity.forgetGuestCredential?.bind(identity)
    const startGuest = identity.requestGuestCredential?.bind(identity)
    const linkGuest = identity.linkGuestCredential?.bind(identity)
    const chooseGuest = identity.chooseGuestAccountCredential?.bind(identity)
    const email = emailAuthentication(identity)
    if (email) {
      this.requestEmailCode = email.request
      this.verifyEmailCode = (challenge, code, secureGuest) => this.verifyEmailAccount(email.verify, challenge, code, secureGuest)
    }
    const recoverLinkedGuest = identity.recoverLinkedGuestCredential?.bind(identity)
    if (forgetGuest) this.forgetGuest = () => this.runGuestOperation(async () => {
      if (this.account) throw new Error('Sign out before forgetting a guest account.')
      const owner = this.remembered?.read()
      if (owner && !owner.startsWith('guest_')) throw new Error('Cannot forget an active registered account.')
      await this.signOut()
      await forgetGuest()
    })
    if (startGuest) this.startGuest = async () => {
      if (this.account || this.credentialRequest || this.restoring) throw new Error('An account is already active.')
      return this.runGuestOperation(() => this.connect(startGuest))
    }
    if (linkGuest) this.linkGuest = () => this.runGuestOperation(async () => {
      const account = this.account
      const token = this.token
      if (account?.accountKind !== 'guest' || !token) throw new Error('A guest account is required.')
      return this.linkSelectedAccount(token, account.userId, () => linkGuest(account.userId, token))
    })
    if (chooseGuest) this.chooseGuestAccount = (choice, comparison) => this.runGuestOperation(async () => {
      const account = this.account
      const token = this.token
      const decoded = decodeAccountChoiceComparison(comparison)
      if (account?.accountKind !== 'guest' || !token || !decoded || decoded.guest.userId !== account.userId ||
          (choice !== 'guest' && choice !== 'existing')) throw new Error('A matching guest account is required.')
      return this.linkSelectedAccount(token, decoded[choice].userId, () => chooseGuest(account.userId, token, choice, decoded))
    })
    if (recoverLinkedGuest) this.recoverLinkedGuest = () => this.runGuestOperation(async () => {
      const owner = this.remembered?.read()
      if (!owner?.startsWith('guest_')) throw new Error('A remembered guest account is required.')
      const account = await this.connect(() => recoverLinkedGuest(owner), owner)
      if (account.accountKind !== 'registered') throw new Error('Linked account was not found.')
      return account
    })
    this.mode = mode
    this.remembered = remembered
    this.transport = new CloudHttpTransport(baseUrl, fetcher, httpOptions)
    if (pushDevice) this.pushNotifications = createCloudPushPreferences(pushDevice, { transport: this.transport,
      current: () => this.account ? { owner: this.account.userId, epoch: this.generation } : undefined,
      accessToken: () => this.token, signal: () => this.accountAbort.signal })
    this.billing = createBillingClient(this, this.accountAccess, payments)
    if (shopStorage) this.shop = new CloudShopClient(this.accountAccess.request, shopStorage,
      () => this.shopAccount(), receipt => {
        if ((this.account?.progress?.revision ?? 0) <= receipt.command.expectedRevision) this.lastInventoryReadAt = null
      })
    requireCloudHttps(baseUrl)
  }
  readonly requestEmailCode?: (email: string) => Promise<{ challengeId: string }>
  readonly verifyEmailCode?: (challenge: string, code: string, secureGuest: boolean) => Promise<CloudAccount>
  readonly hasGuestRecovery?: () => Promise<boolean>
  readonly forgetGuest?: () => Promise<void>
  readonly recoverLinkedGuest?: () => Promise<CloudAccount>
  readonly startGuest?: () => Promise<CloudAccount>
  readonly linkGuest?: () => Promise<CloudAccount>
  readonly chooseGuestAccount?: (choice: AccountChoice, comparison: AccountChoiceComparison) => Promise<CloudAccount>

  private async verifyEmailAccount(verifyEmail: NonNullable<PlayerAuthenticationPort['verifyEmailCodeCredential']>,
    challenge: string, code: string, secureGuest: boolean): Promise<CloudAccount> {
    if (secureGuest) return this.runGuestOperation(async () => {
      const account = this.account
      const token = this.token
      if (account?.accountKind !== 'guest' || !token) throw new Error('A guest account is required.')
      return this.linkSelectedAccount(token, account.userId, () => verifyEmail(challenge, code, account.userId, token))
    })
    if (this.account || this.credentialRequest || this.restoring || this.guestOperation) throw new Error('Sign out before switching accounts.')
    const expected = this.remembered?.read() ?? undefined
    return this.connect(() => verifyEmail(challenge, code, expected, undefined, Boolean(expected)), expected, undefined, 'registered')
  }

  private async linkSelectedAccount(token: string, owner: string, link: () => Promise<string>): Promise<CloudAccount> {
    const pushCleanup = owner !== this.account?.userId ? this.pushNotifications?.disconnectCurrent() : undefined
    this.linkingToken = token
    const generation = this.advanceGeneration()
    try {
      if (pushCleanup !== undefined) await pushCleanup
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      const credential = await link()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      return await this.connectSelectedAccount(credential, owner)
    } finally { this.linkingToken = undefined }
  }

  private async connectSelectedAccount(credential: string, owner: string): Promise<CloudAccount> {
    // The native session is durable once the server confirms the link or choice.
    if (this.remembered && !this.remembered.write(owner)) {
      this.advanceGeneration(true)
      this.account = undefined
      this.token = undefined
      this.userId = undefined
      this.pendingRemembered = { owner, credential }
      throw new Error('Could not remember this account on the device. Reconnect to retry.')
    }
    return this.connect(() => Promise.resolve(credential), owner, undefined, 'registered')
  }
  private pendingRemembered: { owner: string; credential: string } | undefined
  private async retryRememberedAccount(): Promise<CloudAccount> {
    const pending = this.pendingRemembered
    if (!pending || !this.remembered?.write(pending.owner)) throw new Error('Could not remember this account on the device.')
    this.pendingRemembered = undefined
    return this.connect(() => Promise.resolve(pending.credential), pending.owner, undefined, 'registered')
  }

  private async runGuestOperation<T>(operation: () => Promise<T>): Promise<T> {
    if (this.guestOperation || this.credentialRequest !== undefined || this.restoring !== undefined) throw new Error('A sign-in request is already in progress.')
    this.guestOperation = true
    try { return await operation() } finally { this.guestOperation = false }
  }

  private advanceGeneration(resetDiagnostics = false): number {
    if (this.rehearsalTimer !== undefined) clearTimeout(this.rehearsalTimer)
    this.rehearsalTimer = undefined
    this.liveRefreshRequired = false
    this.accountAbort.abort(new Error('Account changed.'))
    this.accountAbort = new AbortController()
    if (resetDiagnostics) this.transport.reset()
    return ++this.generation
  }
  async signIn(): Promise<CloudAccount> {
    if (this.pendingRemembered) return this.retryRememberedAccount()
    if (this.signingOut !== undefined || this.credentialRequest || this.guestOperation) throw new Error('An account request is already in progress.')
    if (this.account?.accountKind === 'guest') {
      if (!this.linkGuest) throw new Error('Guest account linking is unavailable.')
      return this.linkGuest()
    }
    // An explicit switch replaces the remembered account, even if cancelled.
    if (this.pushNotifications !== undefined) {
      const generation = this.generation
      await this.pushNotifications.disconnectCurrent()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
    }
    if (this.remembered && !this.remembered.clear()) throw new Error('Could not clear the remembered account.')
    return this.connect(() => this.requestCredentialOnce())
  }

  needsCredentialRenewal(): boolean {
    return Boolean(this.token && this.canRestore() && this.credentialExpiresAt !== null &&
      this.credentialExpiresAt <= Date.now())
  }

  requiresReconnect(): boolean {
    return Boolean(this.pendingRemembered || (this.remembered?.read() && (!this.account || !this.token || this.needsCredentialRenewal())))
  }

  /** Reuse an in-memory credential only for retrying a failed read of the same remembered account. */
  private retryCredential(expected: string): string | undefined {
    if (this.userId !== expected || (!this.lastAccountFailure && !this.token?.startsWith('tf1a.')) || this.account ||
      (this.credentialExpiresAt !== null && this.credentialExpiresAt <= Date.now())) return undefined
    return this.token
  }

  /** Explicit user gesture; verify the same remembered account and preserve backup consent. */
  async reconnect(): Promise<CloudAccount> {
    if (this.pendingRemembered) return this.retryRememberedAccount()
    const expected = this.remembered?.read()
    if (!expected) return this.signIn()
    if (this.signingOut !== undefined || this.credentialRequest || this.restoring !== undefined) throw new Error('An account request is already in progress.')
    this.automaticRestoreBlocked = undefined
    const retry = this.retryCredential(expected)
    return this.connect(async () => {
      if (retry) return retry
      try { return await this.requestCredentialOnce() }
      catch (error) {
        if (!(error instanceof SessionUnavailable) && this.remembered?.read() === expected) this.automaticRestoreBlocked = error instanceof Error ? error.message : 'Sign-in failed.'
        throw error
      }
    }, expected)
  }

  private requestCredentialOnce(owner?: string): Promise<string> {
    if (this.credentialRequest) {
      if (owner && this.credentialRequest.owner === owner) return this.credentialRequest.promise
      return Promise.reject(new Error('A sign-in request is already in progress.'))
    }
    if (owner && !this.identity.requestAutomaticCredential) return Promise.reject(new Error('Automatic sign-in is unavailable.'))
    const promise = owner && this.identity.requestAutomaticCredential
      ? this.identity.requestAutomaticCredential() : this.identity.requestCredential()
    const pending = owner ? { owner, promise } : { promise }
    this.credentialRequest = pending
    void promise.then(() => {
      if (this.credentialRequest === pending) this.credentialRequest = undefined
    }, (error: unknown) => {
      if (this.credentialRequest !== pending) return
      this.credentialRequest = undefined
      if (!(error instanceof SessionUnavailable) && pending.owner && this.remembered?.read() === pending.owner) {
        this.automaticRestoreBlocked = error instanceof Error ? error.message : 'Automatic sign-in failed.'
      }
    })
    return promise
  }

  needsRefresh(): boolean {
    const age = this.lastInventoryReadAt === null ? Infinity : Date.now() - this.lastInventoryReadAt
    return !this.account || !this.token || this.needsCredentialRenewal() || age < 0 || age >= INVENTORY_FRESH_MS
  }

  connectionDiagnostics(): CloudConnectionDiagnostics {
    const deviceSession = this.identity.sessionDiagnostics?.()
    return { credentialExpiresAt: this.credentialExpiresAt, lastCredentialMs: this.lastCredentialMs,
      lastInventoryReadMs: this.lastInventoryReadMs, lastInventoryReadAt: this.lastInventoryReadAt, transport: this.transport.diagnostics(),
      ...(deviceSession ? { deviceSession } : {}),
      ...(!this.account && this.token?.startsWith('tf1a.') && !this.automaticRestoreBlocked && !this.lastAccountFailure
        ? { restorePending: true } : {}),
      ...(this.lastAccountFailure ? { lastAccountFailure: this.lastAccountFailure } : {}) }
  }

  accountEpoch(): number { this.expireRehearsalIfNeeded(); return this.generation }

  subscribeRehearsal(listener: () => void): () => void { return this.rehearsalEvents.subscribe(listener) }

  rehearsalKey(): string | undefined {
    this.expireRehearsalIfNeeded()
    return this.account?.rehearsal?.runId
  }

  private expireRehearsalIfNeeded(): void {
    if (!this.account?.rehearsal || Date.now() < this.account.rehearsal.expiresAt) return
    this.clearRehearsalScope()
    // Refresh the live inventory without ever replaying the expired request.
    void this.request('inventory').catch((error: unknown) => {
      console.error('Could not refresh live inventory after season rehearsal ended.', error)
    })
  }

  private clearRehearsalScope(): void {
    this.advanceGeneration()
    this.account = undefined
    this.lastInventoryReadAt = null
    this.liveRefreshRequired = true
    this.rehearsalEvents.publish()
  }

  private scheduleRehearsalExpiry(scope: SeasonRehearsal): void {
    const delay = Math.min(Math.max(0, scope.expiresAt - Date.now()), 2_147_483_647)
    this.rehearsalTimer = setTimeout(() => {
      this.rehearsalTimer = undefined
      this.expireRehearsalIfNeeded()
      if (this.account?.rehearsal?.runId === scope.runId) this.scheduleRehearsalExpiry(scope)
    }, delay)
  }

  private scopedPath(path: string, method: string): string {
    this.expireRehearsalIfNeeded()
    if (this.liveRefreshRequired && path !== 'inventory') throw new Error('Refresh live inventory before continuing.')
    const scope = this.account?.rehearsal
    if (!scope) return path
    // The published skin catalog is read-only and does not contain player ownership.
    if (method === 'GET' && path.split('?')[0] === 'vehicle-skins') return path
    return rehearsalPath(scope, path, method)
  }
  rememberedUserId(): string | null { return this.remembered?.read() ?? null }
  canRestore(): boolean {
    return Boolean(this.pendingRemembered || (this.remembered?.read() && this.identity.requestAutomaticCredential))
  }

  restore(signal?: AbortSignal): Promise<CloudAccount | undefined> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.restoring !== undefined) return this.restoring
    if (this.pendingRemembered) return this.retryRememberedAccount()
    if (this.account && this.token) return Promise.resolve(this.account)
    const expected = this.remembered?.read()
    if (!expected || !this.identity.requestAutomaticCredential) return Promise.resolve(undefined)
    if (this.automaticRestoreBlocked) return Promise.reject(new Error(`Reconnect in Profile. Last automatic sign-in: ${this.automaticRestoreBlocked}`))
    const retry = this.retryCredential(expected)
    const pending = this.connect(() => retry ? Promise.resolve(retry) : this.requestCredentialOnce(expected), expected, signal).catch((error: unknown) => {
      if (error instanceof ExpiredCredential && this.remembered?.read() === expected) this.automaticRestoreBlocked = error.message
      throw error
    })
    this.restoring = pending
    void pending.then(() => {
      if (this.restoring === pending) this.restoring = undefined
    }, () => {
      if (this.restoring === pending) this.restoring = undefined
    })
    return pending
  }

  private async handleConnectionFailure(error: unknown, expected?: string, signal?: AbortSignal): Promise<void> {
    if (error instanceof SessionUnavailable && error.status === 410) {
      await this.signOut().catch(() => undefined)
      throw new Error(`This ${GAME_NAME} account is being deleted.`, { cause: error })
    }
    if (error instanceof SessionUnavailable) this.lastAccountFailure = { route: 'session', status: error.status }
    // The one-time code was consumed and the normal account read retries ran
    // out. A browser has no remembered identity to resume this session later.
    if (this.emailOnly && this.token && error instanceof TemporaryAccountFailure) {
      await this.signOut().catch(() => undefined)
      throw new Error('Code accepted, but your account could not load. Wait a moment, then tap Resend code.', { cause: error })
    }
    // A temporary API failure is not a Google credential failure. Keep only the
    // same-account credential in memory; never expose a partially loaded account.
    const keepCredential = this.canReuseFailedCredential(expected, error, signal)
    this.account = undefined
    this.lastInventoryReadAt = null
    if (!keepCredential) {
      this.token = undefined
      this.userId = undefined
      this.credentialExpiresAt = null
    }
  }

  private async connect(credentialProvider: () => Promise<string>, expected?: string, signal?: AbortSignal, expectedKind?: CloudAccount['accountKind']): Promise<CloudAccount> {
    if (this.signingOut !== undefined) throw new Error('Sign-out in progress. Try again in a moment.')
    const generation = this.advanceGeneration(expected === undefined)
    this.restoring = undefined
    this.token = undefined
    this.userId = expected
    this.account = undefined
    this.credentialExpiresAt = null
    this.lastInventoryReadAt = null
    this.lastInventoryReadMs = null
    this.lastCredentialMs = null
    this.lastAccountFailure = undefined
    try {
      signal?.throwIfAborted()
      const credentialStarted = Date.now()
      const credential = await abortableCredential(credentialProvider(), signal)
      signal?.throwIfAborted()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      if (!credential) throw new Error('Google did not return a credential.')
      this.token = credential
      this.credentialExpiresAt = credentialExpiry(credential)
      this.lastCredentialMs = Math.max(0, Date.now() - credentialStarted)
      const account = await this.readAccount(signal)
      signal?.throwIfAborted()
      if (generation !== this.generation) throw new Error('Sign-in changed.')
      if (expectedKind && account.accountKind !== expectedKind) throw new Error('Cloud account changed.')
      if (this.remembered && !this.remembered.write(account.userId)) throw new Error('Could not remember this account on the device.')
      this.automaticRestoreBlocked = undefined
      this.pushNotifications?.refreshQuietly()
      return account
    } catch (error) {
      if (generation === this.generation) {
        await this.handleConnectionFailure(error, expected, signal)
      }
      throw error
    }
  }

  private canReuseFailedCredential(expected: string | undefined, error: unknown, signal?: AbortSignal): boolean {
    if (expected === undefined || this.remembered?.read() !== expected) return false
    if (signal?.aborted) return Boolean(this.token?.startsWith('tf1a.'))
    return error instanceof TemporaryAccountFailure
  }

  signOut(): Promise<void> {
    this.signingOut ??= this.disconnect().finally(() => { this.signingOut = undefined })
    return this.signingOut
  }

  private async disconnect(): Promise<void> {
    const pushCleanup = this.pushNotifications?.disconnectCurrent()
    this.advanceGeneration(true)
    this.pendingRemembered = undefined
    this.lastAccountFailure = undefined
    this.restoring = undefined
    this.token = undefined
    this.userId = undefined
    this.account = undefined
    this.credentialExpiresAt = null
    this.lastCredentialMs = null
    this.lastInventoryReadAt = null
    this.lastInventoryReadMs = null
    if (this.credentialRequest) delete this.credentialRequest.owner
    // Home sync must not reopen the old account if storage refused to forget it.
    const failure = this.remembered && !this.remembered.clear() ? 'Could not remove the remembered account from this device.' : undefined
    this.automaticRestoreBlocked = failure
    try { if (pushCleanup !== undefined) await pushCleanup }
    finally { await this.identity.clearCredentialState() }
    if (failure) throw new Error(failure)
  }

  async refresh(signal?: AbortSignal, allowCredentialRequest = true): Promise<CloudAccount> {
    signal?.throwIfAborted()
    if (!allowCredentialRequest && (!this.token || this.needsCredentialRenewal() || this.restoring !== undefined)) {
      throw new Error('Account needs reconnection. Open Profile to reconnect.')
    }
    if (this.needsCredentialRenewal() && this.restoring === undefined) {
      this.token = undefined
      this.account = undefined
      this.lastInventoryReadAt = null
    }
    if (this.restoring !== undefined || !this.token) {
      const restored = await this.restore(signal)
      if (restored) return restored
      throw new Error('Sign in to access cloud progression.')
    }
    const durable = this.token.startsWith('tf1a.')
    try {
      return await this.readAccount(signal)
    } catch (error) {
      if (!(error instanceof ExpiredCredential) || !allowCredentialRequest || durable) throw error
      const restored = await this.restore(signal)
      if (restored) return restored
      throw error
    }
  }

  private async readAccount(signal?: AbortSignal): Promise<CloudAccount> {
    if (this.liveRefreshRequired) return this.request('inventory', undefined, signal)
    if (this.mode === true) return this.request('session', undefined, signal)
    if (this.mode !== 'discover' || (this.account && !this.account.authOnly)) return this.request('inventory', undefined, signal)
    const generation = this.generation
    const session = await this.request('session', undefined, signal)
    signal?.throwIfAborted()
    if (generation !== this.generation) throw new Error('Account changed.')
    if (!session.inventoryEnabled) return session
    return this.request('inventory', undefined, signal)
  }
  snapshot() { this.expireRehearsalIfNeeded(); return this.account }

  private shopAccount() {
    const account = this.snapshot()
    if (!account?.progress || account.authOnly || account.rehearsal) return undefined
    return { owner: account.userId, epoch: this.generation }
  }

  startSeasonRehearsal(): Promise<CloudAccount> {
    this.expireRehearsalIfNeeded()
    if (!this.account?.rehearsalAvailable || this.account.rehearsal) return Promise.reject(new Error('Season rehearsal is unavailable.'))
    return this.request('rehearsal/start', {})
  }

  advanceSeasonRehearsal(): Promise<CloudAccount> {
    if (!this.rehearsalKey()) return Promise.reject(new Error('Start a season rehearsal first.'))
    return this.request('advance', { expectedRevision: this.revision() })
  }

  closeSeasonRehearsal(): Promise<CloudAccount> {
    if (!this.rehearsalKey()) return Promise.reject(new Error('Start a season rehearsal first.'))
    return this.request('close', {})
  }
  async acceptCommunityPolicy(): Promise<void> {
    if (this.account?.acceptedCommunityPolicyVersion === COMMUNITY_POLICY_VERSION) return
    const account = await this.request('accept-community-policy', { policyVersion: COMMUNITY_POLICY_VERSION })
    if (account.acceptedCommunityPolicyVersion !== COMMUNITY_POLICY_VERSION) throw new Error('Community rules acceptance was not confirmed.')
  }
  initialize(legacy?: QuestLedger) { return this.request('initialize', legacy ? { legacy } : {}) }
  recordActivity(activity: CasualActivity, signal?: AbortSignal) { return this.request('activity', { ...activity, economyProtocol: 1 }, signal) }
  async recordDrivingTime(owner: DrivingOwner, minutes: readonly DrivingMinute[]): Promise<void> {
    if (this.account?.userId !== owner.userId || this.generation !== owner.epoch || !this.account.progress ||
        this.account.authOnly || this.account.rehearsal) throw new Error('Driving time account unavailable.')
    await this.accountRequest('driving-time', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ minutes }) }, async response => {
      if (response.status !== 204) throw new Error('Invalid driving time acknowledgement.')
    })
  }
  syncRacerDialogue(racer: string, entries: readonly DialogueMemory[]) {
    return syncDialogue(this.accountAccess.request, this.snapshot(), racer, entries)
  }
  liveEvents(signal?: AbortSignal): Promise<readonly LiveEventProgress[]> {
    return this.accountRequest('events', { method: 'GET' }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || !('events' in result)) throw new Error('Invalid live event response.')
      return decodeLiveEventList(result.liveEvents)
    }, signal)
  }
  async claimLiveEvent(eventId: string, signal?: AbortSignal): Promise<LiveEventClaim> {
    if (!announcementId(eventId)) throw new Error('Live event unavailable.')
    const rehearsal = Boolean(this.rehearsalKey())
    const owner = this.account?.userId
    const epoch = this.generation
    const result = await this.accountRequest(backgroundCapablePath(`events/${encodeURIComponent(eventId)}/claim`), {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}',
    }, async response => decodeLiveEventClaim(await response.json(), eventId, rehearsal), signal)
    const account = this.account
    if (!account || account.userId !== owner || this.generation !== epoch) throw new Error('Account changed.')
    if (!account.progress || account.progress.revision <= result.progress.revision) this.account = { ...account, progress: result.progress }
    return { event: result.event, transaction: result.transaction }
  }
  spinForgeWheel(spin: import('@/domain/progression/forgePass').ForgeSpin) { return this.request('forge-pass/spin', spin) }
  spinForgeWheelBatch(spins: readonly import('@/domain/progression/forgePass').ForgeSpin[]) {
    return this.request('forge-pass/spin-batch', { spins })
  }
  claim(claim: QuestClaim) { return this.request('claim', claim) }
  claimDriverLevel(level: number) { return this.request('driver-claim', { level }) }
  startCareerRace(setup: CareerRaceStart, signal?: AbortSignal) {
    return this.accountRequest('driver-start', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(setup) }, async response => decodeCareerRaceId(await response.json()), signal)
  }
  finishCareerRace(finish: CareerRaceFinish) {
    return this.accountRequest('driver-finish', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(finish) }, async response => decodeCareerReceipt(await response.json(), finish.raceId))
  }
  readCareerReceipt(raceId: string) {
    return this.accountRequest(`driver-receipt?${new URLSearchParams({ raceId })}`, { method: 'GET' },
      async response => decodeCareerReceipt(await response.json(), raceId))
  }
  async paint(car: CarId, choice: PaintChoice) {
    return this.request('paint', { car, choice, expectedRevision: this.revision() })
  }
  async convertPaint(car: CarId, color: PaintColor, batches = 1) {
    if (!isPaintConversionBatchCount(batches)) throw new Error('Invalid paint conversion batch count.')
    return this.request('paint-convert', { car, color, expectedRevision: this.revision(),
      expectedCost: PAINT_CONVERSION_COST * batches, ...(batches === 1 ? {} : { batches }) })
  }
  acknowledgeRacerCard(week: number) { return this.request('card-reveal', { week }) }
  async equipSeasonBackground(backgroundId: string | null) {
    return this.request('season-background', { backgroundId, expectedRevision: this.revision() })
  }

  async equipProfileAvatar(avatarId: string | null) {
    return this.request('avatar', { avatarId, expectedRevision: this.revision() })
  }

  async equipOutfit(car: CarId, outfitId: string, revealWeek?: number) {
    return this.request('outfit', { car, outfitId, expectedRevision: this.revision(), ...(revealWeek === undefined ? {} : { revealWeek }) })
  }
  backupTrack(content: string): Promise<CloudTrackRevision> { return this.storageClient.backupTrack(content) }
  listTrackBackups(cursor?: string): Promise<CloudTrackPage> { return this.storageClient.listTrackBackups(cursor) }
  restoreTrackBackup(trackId: string, revision: string): Promise<string> { return this.storageClient.restoreTrackBackup(trackId, revision) }
  listPersonal(kind: PersonalSyncKind, cursor?: string, signal?: AbortSignal): Promise<PersonalSyncPage> {
    return this.storageClient.listPersonal(kind, cursor, signal)
  }
  downloadReceivedReplay(reference: ReceivedReplayReference, signal?: AbortSignal): Promise<string> {
    return this.storageClient.downloadReceivedReplay(reference, signal)
  }

  findPublicTrack(localTrackId: string): Promise<PublicTrackListing | null> { return this.marketplace.findPublicTrack(localTrackId) }
  publishPublicTrack(localTrackId: string, content: string, policyVersion: string, driftProof?: DriftPublicationProof): Promise<PublicTrackListing> {
    return this.marketplace.publishPublicTrack(localTrackId, content, policyVersion, driftProof)
  }
  unpublishPublicTrack(trackId: string): Promise<void> { return this.marketplace.unpublishPublicTrack(trackId) }
  issueRankedRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.ranked.issueRankedRace(input, signal)
  }
  issueOwnedGhostRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.ranked.issueOwnedGhostRace(input, signal)
  }
  submitRankedRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.ranked.submitRankedRace(ticket, controls, signal)
  }
  submitOwnedGhostRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.ranked.submitOwnedGhostRace(ticket, controls, signal)
  }

  listPublicTracks(cursor?: string, sort: PublicTrackSort = 'new', search = '', filters: PublicTrackFilters = {}): Promise<PublicTrackPage> {
    return this.marketplace.listPublicTracks(cursor, sort, search, filters)
  }
  votePublicTrack(trackId: string, revision: string, value: PublicTrackVote): Promise<PublicTrackListing> {
    return this.marketplace.votePublicTrack(trackId, revision, value)
  }
  reportPublicTrack(trackId: string, revision: string, kind: CommunityReportKind, reason: CommunityReportReason): Promise<void> {
    return this.marketplace.reportPublicTrack(trackId, revision, kind, reason)
  }
  blockPublicCreator(trackId: string): Promise<void> { return this.marketplace.blockPublicCreator(trackId) }
  unblockPublicCreator(creatorKey: string): Promise<void> { return this.marketplace.unblockPublicCreator(creatorKey) }
  listBlockedCreators(): Promise<readonly BlockedCreator[]> { return this.marketplace.listBlockedCreators() }
  downloadPublicTrack(trackId: string): Promise<DownloadedPublicTrack> { return this.marketplace.downloadPublicTrack(trackId) }

  uploadPersonal(kind: PersonalSyncKind, key: string, content: string, signal?: AbortSignal, write?: PersonalSyncWrite): Promise<PersonalSyncItem> {
    return this.storageClient.uploadPersonal(kind, key, content, signal, write)
  }
  downloadPersonal(kind: PersonalSyncKind, id: string, signal?: AbortSignal, key?: string): Promise<PersonalSyncItem & { content: string }> {
    return this.storageClient.downloadPersonal(kind, id, signal, key)
  }
  inbox(before?: string, signal?: AbortSignal, unreadOnly = false): Promise<InboxPage> { return this.social.inbox(before, signal, unreadOnly) }
  friends(signal?: AbortSignal): Promise<readonly Friend[]> { return this.social.friends(signal) }
  findFriend(name: string, signal?: AbortSignal): Promise<string> { return this.social.findFriend(name, signal) }
  creatorFriend(trackId: string, request = false, signal?: AbortSignal): Promise<Friend | null> { return this.social.creatorFriend(trackId, request, signal) }
  requestFriend(name: string, signal?: AbortSignal): Promise<void> { return this.social.requestFriend(name, signal) }
  actOnFriend(id: string, action: FriendAction, signal?: AbortSignal): Promise<void> { return this.social.actOnFriend(id, action, signal) }
  sendTrackChallenge(recipient: string, content: string, policyVersion: string, signal?: AbortSignal): Promise<void> {
    return this.social.sendTrackChallenge(recipient, content, policyVersion, signal)
  }
  replyTrackChallenge(id: string, content: string, reaction?: import('@/domain/progression/trackChallenge').RaceReaction, signal?: AbortSignal, operation?: { readonly operationId: string; readonly policyVersion: string }): Promise<void> {
    return this.social.replyTrackChallenge(id, content, reaction, signal, operation)
  }
  downloadTrackChallenge(id: string, revision: string, signal?: AbortSignal): Promise<string> { return this.social.downloadTrackChallenge(id, revision, signal) }
  blockChallengeSender(id: string, signal?: AbortSignal): Promise<void> { return this.social.blockChallengeSender(id, signal) }
  reportChallengeSender(id: string, reason: CommunityReportReason, signal?: AbortSignal): Promise<void> { return this.social.reportChallengeSender(id, reason, signal) }
  gifts(cursor?: string, signal?: AbortSignal): Promise<GiftHistoryPage> { return this.social.gifts(cursor, signal) }
  async claimGift(key: string, signal?: AbortSignal): Promise<GiftClaimResult> {
    const epoch = this.generation
    const gift = await this.social.claimGift(key, signal)
    if (epoch !== this.generation) throw new Error('Account changed.')
    this.lastInventoryReadAt = null
    try {
      await this.refresh(signal, false)
    } catch (error) {
      signal?.throwIfAborted()
      if (epoch !== this.generation) throw new Error('Account changed.', { cause: error })
      console.error('Gift claimed, but inventory refresh failed', error)
      return { gift, inventoryRefreshFailed: true }
    }
    signal?.throwIfAborted()
    if (epoch !== this.generation) throw new Error('Account changed.')
    return { gift, inventoryRefreshFailed: false }
  }
  async claimInboxGift(id: string, signal?: AbortSignal): Promise<PaintTransaction | undefined> {
    const transaction = await this.social.claimInboxGift(id, signal)
    // Refresh the wallet projection from the server after the atomic claim.
    await this.refresh(signal, false)
    return transaction
  }
  markInboxRead(id: string, signal?: AbortSignal): Promise<void> { return this.social.markInboxRead(id, signal) }

  async paintHistory(before?: number, signal?: AbortSignal): Promise<PaintHistoryPage> {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 2)) throw new Error('Invalid history cursor.')
    if (!this.account?.progress) throw new Error('Paint inventory unavailable.')
    return this.accountRequest(`paint-history?v=2${before === undefined ? '' : `&before=${before}`}`, { method: 'GET' }, async response => {
      const page = decodePaintHistory(await response.json())
      if (!page || (before !== undefined && page.items.some(item => item.sequence >= before))) throw new Error('Invalid paint history.')
      return page
    }, signal)
  }

  async progressionHistory(signal?: AbortSignal): Promise<ProgressionHistory> {
    if (!this.account?.progress) throw new Error('Cloud progression unavailable.')
    return this.accountRequest('progression-history', { method: 'GET' }, async response => {
      const history = decodeProgressionHistory(await response.json())
      if (!history) throw new Error('Invalid progression history.')
      return history
    }, signal)
  }

  async requestAccountDeletion(): Promise<void> {
    await this.accountRequest('account-deletion', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ confirm: true }) }, async response => {
      const result: unknown = await response.json()
      if (response.status !== 202 || !object(result) || result.accepted !== true) throw new Error('Invalid deletion acknowledgement.')
    })
  }

  async submitWeeklyReward(submission: WeeklyRewardSubmission, signal?: AbortSignal): Promise<void> {
    await this.accountRequest('rewards', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(submission) }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || value.accepted !== true) throw new Error('Invalid reward acknowledgement.')
    }, signal)
  }

  reconcileRewards(signal?: AbortSignal): Promise<RewardIntegrity> {
    return this.accountRequest('rewards/reconcile', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: '{}' }, async response => {
      const result = decodeRewardIntegrity(await response.json())
      if (!result) throw new Error('Invalid reward integrity response.')
      return result
    }, signal)
  }

  reservePlayerName(name: string, signal?: AbortSignal): Promise<string> {
    return this.writePlayerName('profile/name', name, signal)
  }

  ensurePlayerName(name: string, signal?: AbortSignal): Promise<string> {
    return this.writePlayerName('profile/name/ensure', name, signal)
  }

  private writePlayerName(path: string, name: string, signal?: AbortSignal): Promise<string> {
    return this.accountRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ name }) }, async response => {
      const value: unknown = await response.json()
      const accepted = object(value) && normalizeDisplayName(value.name)
      if (!accepted) throw new Error('Invalid player name acknowledgement.')
      return accepted
    }, signal)
  }

  seasonChampionship(...args: Parameters<CloudCupClient['seasonChampionship']>) { return this.cup.seasonChampionship(...args) }
  cupLeaderboard(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) { return this.cup.cupLeaderboard(board, difficulty, signal, week) }
  cupRank(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupRankResponse> { return this.cup.cupRank(board, difficulty, signal, week) }
  officialCupAttempt(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> { return this.cup.officialCupAttempt(body, signal) }
  async arcade() {
    const { createArcadeClient } = await import('../playground/arcadeClient')
    return createArcadeClient(this.accountAccess, () => this.snapshot())
  }
  vehicleSkinCatalog(signal?: AbortSignal) {
    return readVehicleSkinCatalog(this.accountAccess, () => this.account?.cupPracticeAllowed === true, signal)
  }
  cupPractice(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> { return this.cup.cupPractice(body, signal) }
  weeklyCupConfiguration(week: number, signal?: AbortSignal): Promise<WeeklyCupConfiguration> { return this.cup.weeklyCupConfiguration(week, signal) }
  currentWeeklyCupConfiguration(signal?: AbortSignal): Promise<WeeklyCupConfiguration> { return this.cup.currentWeeklyCupConfiguration(signal) }
  weeklyLeaderGhost(week: number, signal?: AbortSignal, configuration?: WeeklyCupConfiguration): Promise<WeeklyLeaderGhost | null> {
    return this.cup.weeklyLeaderGhost(week, signal, configuration)
  }
  fixedCupLeaderGhost(board: SoloFixedCupBoard, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null> {
    return this.cup.fixedCupLeaderGhost(board, signal)
  }
  verifiedCupLeaderRound(week: number, round: number, projection?: string, signal?: AbortSignal, rival?: VerifiedCupRival): Promise<unknown> {
    return this.cup.verifiedCupLeaderRound(week, round, projection, signal, rival)
  }
  weeklyCupCourse(week: number, revision: string, trackId: string, signal?: AbortSignal): Promise<RemoteCupCourse> {
    return this.cup.weeklyCupCourse(week, revision, trackId, signal)
  }
  moderateCupEntry(board: CupBoardContext, target: CupEntryModeration,
    action: { readonly type: 'block' } | { readonly type: 'report'; readonly kind: 'cup-entry' | 'creator'; readonly reason: CommunityReportReason }): Promise<void> {
    return this.cup.moderateCupEntry(board, target, action)
  }
  publishCupResult(run: CupSubmission, name: string, signal?: AbortSignal, ghosts?: readonly WeeklyRoundGhost[], cupRevision?: string) {
    return this.cup.publishCupResult(run, name, signal, ghosts, cupRevision)
  }
  withdrawCupResult(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) {
    return this.cup.withdrawCupResult(board, difficulty, signal, week)
  }
  claimWeeklyCupReward(week: number, difficulty: DifficultyId, signal?: AbortSignal) {
    return this.cup.claimWeeklyCupReward(week, difficulty, signal)
  }

  private async accountRequest<T>(path: string, init: RequestInit,
    decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    const account = this.account
    const token = this.token
    const generation = this.generation
    if (!account || !token || this.restoring !== undefined || this.needsCredentialRenewal()) throw new Error('Cloud account unavailable. Reconnect in Profile.')
    const routedPath = this.scopedPath(path, init.method ?? 'GET')
    if (generation !== this.generation) throw new Error('Account changed.')
    const result = await this.authenticatedRequest(routedPath, init, token, { generation, logicalPath: path,
      decode: response => decode(response, account.userId), signal })
    signal?.throwIfAborted()
    this.expireRehearsalIfNeeded()
    if (generation !== this.generation || this.account?.userId !== account.userId) throw new Error('Account changed.')
    return result
  }
  private async authenticatedRequest<T>(path: string, init: RequestInit, token: string, { generation, decode, signal, logicalPath = path }: {
    generation: number
    logicalPath?: string
    decode: (response: Response) => Promise<T>
    signal?: AbortSignal | undefined
  }): Promise<T> {
    const accountRoute = logicalPath === 'session' || logicalPath === 'inventory' ? logicalPath : undefined
    if (token === this.linkingToken) throw new Error('Account linking in progress.')
    try {
      const headers = { ...init.headers, Authorization: `Bearer ${token}`, [SHOP_PROTOCOL_HEADER]: SHOP_PROTOCOL_VERSION }
      const result = await this.transport.send(path, { ...init, headers },
        decode, [signal, this.accountAbort.signal], isChallengeRoute(logicalPath) ? readChallengeRejection : ['driver-finish', 'driver-drift-finish'].includes(logicalPath) ? readCareerFinishRejection : logicalPath === 'initialize' ? async response => {
          if (response.status !== 403) return undefined
          // Only this documented authorization error has a specialized message.
          const failure: unknown = await response.json().catch(() => undefined)
          return object(failure) && failure.error === 'Legacy import is not authorized for this account.'
            ? new Error('Legacy import is not authorized for this account. Refresh after authorization.') : undefined
        } : undefined)
      signal?.throwIfAborted()
      if (generation !== this.generation) throw new Error('Account changed.')
      return result
    } catch (error) {
      signal?.throwIfAborted()
      if (generation !== this.generation) throw new Error('Account changed.')
      // Optional telemetry must not change the account or trigger recovery UI.
      if (logicalPath === 'driving-time') throw error
      return this.handleAuthenticatedFailure(logicalPath, token, accountRoute, error)
    }
  }

  private async handleAuthenticatedFailure(path: string, token: string, accountRoute: 'session' | 'inventory' | undefined, error: unknown): Promise<never> {
    if (!(error instanceof CloudHttpError) || token !== this.token) throw error
    if (accountRoute) this.lastAccountFailure = { route: accountRoute, status: error.status }
    // Only a scoped inventory read can establish that the run has been closed elsewhere.
    if (path === 'inventory' && this.account?.rehearsal && (error.status === 404 || error.status === 409)) throw error
    if (error.status === 410) {
      await this.signOut().catch(() => undefined)
      throw new Error(`This ${GAME_NAME} account is being deleted.`, { cause: error })
    }
    if (error.category === 'authentication') {
      this.token = undefined
      this.userId = undefined
      this.account = undefined
      this.credentialExpiresAt = null
      this.lastInventoryReadAt = null
      if (token.startsWith('tf1a.')) this.automaticRestoreBlocked = 'Device session expired or revoked.'
      this.advanceGeneration()
      throw new ExpiredCredential('Sign-in expired. Reconnect before retrying.', { cause: error })
    }
    // Ranked session conflicts belong to the proof protocol, not inventory.
    // Preserve typed HTTP and decoding failures so callers can distinguish
    // a retryable claim conflict from a malformed server response.
    if (preserveProtocolError(path) || isChallengeRoute(path) || isLiveEventRoute(path)) throw error
    if (error.category === 'conflict') {
      this.lastInventoryReadAt = null
      if (path === 'forge-pass/spin-batch') {
        // Another device may have spent a subset. Reload receipts without drawing replacement slots.
        await this.refresh(undefined, false)
        throw new Error('Your spins changed. Reopen the pass to see the latest rewards.', { cause: error })
      }
      throw new Error('Cloud inventory or snapshot changed (409). Refresh before retrying.', { cause: error })
    }
    if (accountRoute && ['network', 'timeout', 'throttled', 'server', 'not-found'].includes(error.category)) {
      const detail = accountFailureDetail(error)
      throw new TemporaryAccountFailure(`Cloud server temporarily unavailable (${accountRoute}; ${detail}).`, { cause: error })
    }
    // Preserve the validated domain error for callers; diagnostics contain only
    // the safe error category, not the exception message or response body.
    if (exposesDomainError(path, error)) throw error.cause
    throw error
  }

  private revision(): number {
    if (this.mode === true || this.account?.authOnly) throw new Error('Cloud inventory is disabled in the authentication preview.')
    if (!this.account?.progress) throw new Error('Initialize your cloud inventory first.')
    return this.account.progress.revision
  }
  private allowsAction(action: string): boolean {
    if (action === 'session') return true
    if (this.mode === true) return false
    return this.mode !== 'discover' || action === 'inventory' || Boolean(this.account && !this.account.authOnly)
  }

  private validateRehearsalResponse(action: string, previous: SeasonRehearsal | undefined,
    next: SeasonRehearsal | undefined): boolean {
    if (action === 'rehearsal/start') {
      if (previous || !next || next.expiresAt <= Date.now()) throw new Error('Invalid season rehearsal start.')
      return true
    }
    if (action === 'close') {
      if (!previous || next) throw new Error('Invalid season rehearsal closure.')
      return true
    }
    if (previous?.runId !== next?.runId || previous?.seasonId !== next?.seasonId || previous?.expiresAt !== next?.expiresAt) {
      throw new Error('Season rehearsal changed. Refresh your account.')
    }
    return false
  }

  private acceptAccountResponse(action: string, scope: SeasonRehearsal | undefined, sequence: number,
    result: Awaited<ReturnType<typeof decodeAccountResponse>>): CloudAccount {
    const { value, userId, accountKind, progress, transaction, rehearsal } = result
    const changingScope = this.validateRehearsalResponse(action, scope, rehearsal)
    const previous = this.account?.progress
    if (!changingScope && (sequence < this.acceptedSequence || (previous && (!progress || progress.revision < previous.revision)))) {
      throw new Error('Stale cloud inventory response. Refresh before retrying.')
    }
    if (changingScope) this.advanceGeneration()
    this.acceptedSequence = sequence
    this.userId = userId
    this.account = buildCloudAccount(action, this.mode === 'discover', { value, userId, accountKind, progress, transaction, rehearsal })
    if (changingScope && rehearsal) this.scheduleRehearsalExpiry(rehearsal)
    const restoredLive = action === 'inventory' && !rehearsal && this.liveRefreshRequired
    if (restoredLive) this.liveRefreshRequired = false
    if (action === 'inventory' || (action === 'session' && !this.account.inventoryEnabled)) this.lastAccountFailure = undefined
    if (changingScope || restoredLive) this.rehearsalEvents.publish()
    return this.account
  }

  private rehearsalInventoryUnavailable(error: unknown, action: string, scope: SeasonRehearsal | undefined, generation: number): boolean {
    return Boolean(scope && generation === this.generation && action === 'inventory' &&
      error instanceof CloudHttpError && (error.status === 404 || error.status === 409))
  }

  private async request(action: string, body?: unknown, signal?: AbortSignal): Promise<CloudAccount> {
    signal?.throwIfAborted()
    if (!this.allowsAction(action)) throw new Error('Cloud inventory is disabled in the authentication preview.')
    this.expireRehearsalIfNeeded()
    const scope = this.account?.rehearsal
    const routedAction = backgroundCapablePath(this.scopedPath(action, body === undefined ? 'GET' : 'POST'))
    const token = this.token
    const generation = this.generation
    const sequence = ++this.sequence
    if (!token) throw new Error('Sign in to access cloud progression.')
    const started = Date.now()
    let result: Awaited<ReturnType<typeof decodeAccountResponse>>
    try {
      result = await this.authenticatedRequest(routedAction, {
        method: body === undefined ? 'GET' : 'POST',
        ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
      }, token, { generation, logicalPath: action, decode: response =>
        decodeAccountResponse(response, action, () => this.userId, body), signal })
    } catch (error) {
      if (this.rehearsalInventoryUnavailable(error, action, scope, generation)) {
        this.clearRehearsalScope()
        return this.request('inventory')
      }
      throw error
    }
    signal?.throwIfAborted()
    this.expireRehearsalIfNeeded()
    if (generation !== this.generation) throw new Error('Account changed.')
    const account = this.acceptAccountResponse(action, scope, sequence, result)
    // An accepted mutation also contains a complete authoritative inventory.
    this.lastInventoryReadAt = Date.now()
    if (body === undefined) this.lastInventoryReadMs = Math.max(0, Date.now() - started)
    return account
  }
}
