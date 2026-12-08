import { decodeRankedReceipt, decodeRankedSession, encodeRankedProof, rankedRequest, type RankedRaceRequest, type RankedRaceTicket, type RankedRaceReceipt } from './rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'
import { decodeInboxPage, inboxId, type InboxPage } from '@/domain/progression/inbox'
import { decodeFriend, decodeFriends, relationshipId, type Friend, type FriendAction } from '@/domain/progression/friends'
import type { AvatarReward } from '@/domain/progression/seasonalFeature'
import { decodeAvatarRewards } from '@/domain/progression/seasonalQuest'
import { COMMUNITY_POLICY_VERSION, type BlockedCreator, type CommunityReportKind, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import { isVintageSkinState, type VintageSkinState } from '@/domain/progression/vehicleSkins'
import { awardOutfit, decodeRacerCardAwards, type RacerCardAward } from '@/domain/progression/racerCards'
import { decodeWeeklyLeaderGhost, type WeeklyLeaderGhost, type WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { decodeCatalogPreview, type TrackCatalogPreview } from '@/domain/track/catalogPreview'
import { normalizeDisplayName } from '@/domain/track/trackCreator'
import { isTrackShortCode, isTrackTag, type TrackTagId } from '@/domain/track/trackDiscovery'
import { decodeRewardIntegrity, type RewardIntegrity, type WeeklyRewardSubmission } from '@/domain/progression/rewards'
import type { CarId, DifficultyId } from '@/domain/model'
import { decodeCupLeaderboard, decodeCupRankResponse, CUP_RANKING, type CupBoard, type CupEntryModeration, type CupLeaderboard, type CupRankResponse, type CupSubmission } from '@/domain/race/cupLeaderboard'
import { SessionUnavailable, type DeviceSessionDiagnostics } from './deviceSession'
import { CloudHttpError, CloudHttpTransport, type CloudHttpOptions, type CloudHttpDiagnostics } from './cloudHttp'
import { decodePaintHistory, decodePaintTransaction, type PaintHistoryPage, type PaintTransaction } from '@/domain/progression/paintTransaction'
import { decodePaintGarage, decodePaintInventory, paintTotal, type PaintChoice } from '@/domain/progression/carPaint'
import { defaultOutfitSelections, isCollectibleOutfit, MAX_COLLECTIBLE_OUTFITS, type OutfitSelection } from '@/domain/progression/outfits'
import { QUEST_KINDS, QUEST_REWARDS, QUEST_RULES, type QuestPeriod, type QuestClaim, type QuestLedger, type QuestEvent } from '@/domain/progression/quests'

export interface CloudProgress {
  readonly ledger: QuestLedger
  readonly racerCards?: readonly RacerCardAward[]
  readonly avatarRewards?: readonly AvatarReward[]
  readonly ownedOutfits: readonly string[]
  readonly equippedOutfits: OutfitSelection
  readonly vintageSkin?: VintageSkinState
  readonly revision: number
  readonly legacyImported: boolean
}
export interface CloudAccount {
  readonly userId: string
  readonly featureLab?: boolean
  readonly authOnly?: boolean
  readonly inventoryEnabled?: boolean
  readonly legacyImportAllowed?: boolean
  readonly inboxAllowed?: boolean
  readonly trackChallengesAllowed?: boolean
  readonly friendsAllowed?: boolean
  readonly accountDeletionAllowed?: boolean
  readonly trackBackupsAllowed?: boolean
  readonly personalRecordsAllowed?: boolean
  readonly rankedRacingAllowed?: boolean
  readonly progress: CloudProgress | null
  readonly transaction?: PaintTransaction
}

export interface CupBoardContext { readonly board: CupBoard; readonly difficulty: DifficultyId; readonly week?: number }
export type CupMutationAction = 'publish' | 'withdraw' | 'claim-reward'
export interface CupMutationAcknowledgement {
  readonly accepted: true
  readonly action: CupMutationAction
  readonly weeklyReward?: string
}
export type CupMutationResult = CupLeaderboard | CupMutationAcknowledgement

export function decodeCupMutationAcknowledgement(value: unknown, action: CupMutationAction): CupMutationAcknowledgement | undefined {
  if (!object(value) || value.accepted !== true || value.action !== action) return undefined
  if (action === 'claim-reward') {
    if (typeof value.weeklyReward !== 'string' || !/^(blue|red|green|yellow):(world-cup-racer|podium-racer|s1-(common|rare|super-rare|legendary))$/.test(value.weeklyReward)) return undefined
    return { accepted: true, action, weeklyReward: value.weeklyReward }
  }
  return value.weeklyReward === undefined ? { accepted: true, action } : undefined
}
export function isCupMutationAcknowledgement(value: unknown, action: CupMutationAction): value is CupMutationAcknowledgement {
  return decodeCupMutationAcknowledgement(value, action) !== undefined
}
export interface GoogleIdentityPort {
  sessionDiagnostics?(): DeviceSessionDiagnostics
  requestCredential(): Promise<string>
  requestAutomaticCredential?(): Promise<string>
  clearCredentialState(): Promise<void>
}
export interface RememberedCloudAccount {
  read(): string | null
  write(userId: string): boolean
  clear(): boolean
}

export interface CloudTrackRevision {
  readonly trackId: string
  readonly revision: string
  readonly name: string
  readonly createdAt: number
  readonly bytes: number
}
export interface CloudTrackPage {
  readonly items: readonly CloudTrackRevision[]
  readonly cursor?: string
}

/** Public marketplace metadata returned by the authenticated track catalog. */
export type PublicTrackVote = -1 | 0 | 1
export type PublicTrackSort = 'new' | 'top'
export interface PublicTrackListing {
  readonly trackId: string
  /** SHA-256 digest of the exact UTF-8 content payload. */
  readonly revision: string
  readonly name: string
  readonly author: string
  readonly publishedAt: number
  readonly isOwner: boolean
  readonly score: number
  readonly myVote: PublicTrackVote
  readonly preview?: TrackCatalogPreview
  readonly shortCode?: string
  /** Creator ghost duration in seconds. */
  readonly ghostTime?: number
  readonly tags?: readonly TrackTagId[]
}
export interface PublicTrackFilters {
  readonly creatorOf?: string
  readonly environment?: string
  readonly duration?: 'short' | 'medium' | 'long'
  readonly tag?: readonly TrackTagId[]
}
export interface PublicTrackPage {
  readonly items: readonly PublicTrackListing[]
  readonly cursor?: string
}
export interface DownloadedPublicTrack extends PublicTrackListing { readonly content: string }

export interface CasualActivity {
  readonly id: string
  readonly occurredAt: number
  readonly event: QuestEvent
}

export type PersonalSyncKind = 'track' | 'score' | 'ghost'
export interface PersonalSyncItem { readonly id: string; readonly key: string; readonly hash: string; readonly createdAt: number }
export interface PersonalSyncPage { readonly items: readonly PersonalSyncItem[]; readonly cursor?: string }
export type CloudSyncProgress = (fraction: number, phase: string) => void

export interface CloudSyncInfo {
  readonly pendingRewards?: number | null
  readonly rewardIntegrity?: RewardIntegrity | null
  readonly enabled: boolean
  readonly busy: boolean
  readonly lastAttempt: number | null
  readonly lastSuccess: number | null
  readonly lastError: string | null
  readonly lastResult: string | null
  readonly pendingActivities: number | null
  readonly startupFollowupPending?: boolean
  readonly nextRetryAt?: number | null
  readonly phase?: string | null
  readonly errorPhase?: string | null
  readonly phaseDurationsMs?: Readonly<Record<string, number>>
  readonly lastPause?: { readonly at: number; readonly phase: string | null; readonly reason: 'background' | 'offline' | 'navigation' | 'account' } | null
}

export interface CloudConnectionDiagnostics {
  readonly credentialExpiresAt: number | null
  readonly lastCredentialMs: number | null
  readonly lastInventoryReadMs: number | null
  readonly lastInventoryReadAt: number | null
  readonly transport?: CloudHttpDiagnostics
  readonly deviceSession?: DeviceSessionDiagnostics
  readonly restorePending?: boolean
  readonly lastAccountFailure?: { readonly route: 'session' | 'inventory'; readonly status: number | null }
}

const INVENTORY_FRESH_MS = 5 * 60_000

// Unverified JWT metadata is only a scheduling hint; the API still verifies the token.
function credentialExpiry(token: string): number | null {
  try {
    const payload = token.split('.')[1]
    if (!payload) return null
    const value: unknown = JSON.parse(atob(payload.replace(/-/g, '+').replace(/_/g, '/')))
    if (!object(value) || typeof value.exp !== 'number' || !Number.isSafeInteger(value.exp) || value.exp <= 0 ||
        !Number.isSafeInteger(value.exp * 1000)) return null
    return value.exp * 1000
  } catch {
    // Opaque or malformed credential metadata cannot be used to predict expiry.
    return null
  }
}

export interface CloudProgressPort {
  issueOwnedGhostRace?(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket>
  submitOwnedGhostRace?(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt>
  issueRankedRace?(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket>
  submitRankedRace?(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt>
  findPublicTrack?(localTrackId: string): Promise<PublicTrackListing | null>
  publishPublicTrack?(localTrackId: string, content: string, policyVersion: string): Promise<PublicTrackListing>
  unpublishPublicTrack?(trackId: string): Promise<void>
  listPublicTracks?(cursor?: string, sort?: PublicTrackSort, search?: string, filters?: PublicTrackFilters): Promise<PublicTrackPage>
  votePublicTrack?(trackId: string, revision: string, value: PublicTrackVote): Promise<PublicTrackListing>
  downloadPublicTrack?(trackId: string): Promise<DownloadedPublicTrack>
  reportPublicTrack?(trackId: string, revision: string, kind: CommunityReportKind, reason: CommunityReportReason): Promise<void>
  blockPublicCreator?(trackId: string): Promise<void>
  listBlockedCreators?(): Promise<readonly BlockedCreator[]>
  unblockPublicCreator?(creatorKey: string): Promise<void>
  requestAccountDeletion?(): Promise<void>
  reservePlayerName?(name: string, signal?: AbortSignal): Promise<string>
  ensurePlayerName?(name: string, signal?: AbortSignal): Promise<string>
  submitWeeklyReward?(submission: WeeklyRewardSubmission, signal?: AbortSignal): Promise<void>
  reconcileRewards?(signal?: AbortSignal): Promise<RewardIntegrity>
  cupLeaderboard?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupLeaderboard>
  cupRank?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupRankResponse>
  moderateCupEntry?(board: CupBoardContext, target: CupEntryModeration,
    action: { readonly type: 'block' } | { readonly type: 'report'; readonly kind: 'cup-entry' | 'creator'; readonly reason: CommunityReportReason }): Promise<void>
  publishCupResult?(run: CupSubmission, name: string, signal?: AbortSignal, ghosts?: readonly WeeklyRoundGhost[]): Promise<CupMutationResult>
  weeklyLeaderGhost?(week: number, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null>
  withdrawCupResult?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupMutationResult>
  claimWeeklyCupReward?(week: number, difficulty: DifficultyId, signal?: AbortSignal): Promise<CupMutationResult>
  inbox?(before?: string, signal?: AbortSignal, unreadOnly?: boolean): Promise<InboxPage>
  friends?(signal?: AbortSignal): Promise<readonly Friend[]>
  findFriend?(name: string, signal?: AbortSignal): Promise<string>
  requestFriend?(name: string, signal?: AbortSignal): Promise<void>
  creatorFriend?(trackId: string, request?: boolean, signal?: AbortSignal): Promise<Friend | null>
  actOnFriend?(id: string, action: FriendAction, signal?: AbortSignal): Promise<void>
  sendTrackChallenge?(recipient: string, content: string, policyVersion: string, signal?: AbortSignal): Promise<void>
  downloadTrackChallenge?(id: string, revision: string, signal?: AbortSignal): Promise<string>
  blockChallengeSender?(id: string, signal?: AbortSignal): Promise<void>
  reportChallengeSender?(id: string, reason: CommunityReportReason, signal?: AbortSignal): Promise<void>
  claimInboxGift?(id: string, signal?: AbortSignal): Promise<PaintTransaction | undefined>
  markInboxRead?(id: string, signal?: AbortSignal): Promise<void>
  paintHistory?(before?: number, signal?: AbortSignal): Promise<PaintHistoryPage>
  needsRefresh?(): boolean
  needsCredentialRenewal?(): boolean
  requiresReconnect?(): boolean
  reconnect?(): Promise<CloudAccount>
  connectionDiagnostics?(): CloudConnectionDiagnostics
  listPersonal?(kind: PersonalSyncKind, cursor?: string, signal?: AbortSignal): Promise<PersonalSyncPage>
  uploadPersonal?(kind: PersonalSyncKind, key: string, content: string, signal?: AbortSignal, baseHash?: string | null): Promise<PersonalSyncItem>
  downloadPersonal?(kind: PersonalSyncKind, id: string, signal?: AbortSignal): Promise<PersonalSyncItem & { content: string }>
  recordActivity?(activity: CasualActivity, signal?: AbortSignal): Promise<CloudAccount>
  backupTrack?(content: string): Promise<CloudTrackRevision>
  listTrackBackups?(cursor?: string): Promise<CloudTrackPage>
  restoreTrackBackup?(trackId: string, revision: string): Promise<string>
  restore?(signal?: AbortSignal): Promise<CloudAccount | undefined>
  canRestore?(): boolean
  rememberedUserId?(): string | null
  accountEpoch?(): number
  signIn(): Promise<CloudAccount>
  refresh(signal?: AbortSignal, allowCredentialRequest?: boolean): Promise<CloudAccount>
  initialize(legacy?: QuestLedger): Promise<CloudAccount>
  acknowledgeRacerCard?(week: number): Promise<CloudAccount>
  equipOutfit(car: CarId, outfitId: string, revealWeek?: number): Promise<CloudAccount>
  snapshot(): CloudAccount | undefined
  claim(claim: QuestClaim): Promise<CloudAccount>
  paint(car: CarId, choice: PaintChoice): Promise<CloudAccount>
  signOut(): Promise<void>
}

class ExpiredCredential extends Error {}
class TemporaryAccountFailure extends Error {}

/** The token is memory-only. A sign-out/account switch invalidates all in-flight responses. */
export class CloudProgressClient implements CloudProgressPort {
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
  private restoring: Promise<CloudAccount | undefined> | undefined
  private automaticRestoreBlocked: string | undefined
  private credentialRequest: { owner?: string; promise: Promise<string> } | undefined
  constructor(baseUrl: string, private readonly identity: GoogleIdentityPort,
    fetcher: typeof fetch = fetch, private readonly mode: boolean | 'discover' = false,
    private readonly remembered?: RememberedCloudAccount, httpOptions?: CloudHttpOptions) {
    this.transport = new CloudHttpTransport(baseUrl, fetcher, httpOptions)
    const url = new URL(baseUrl)
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      throw new Error('Cloud progression requires HTTPS.')
    }
  }
  private advanceGeneration(resetDiagnostics = false): number {
    this.accountAbort.abort(new Error('Account changed.'))
    this.accountAbort = new AbortController()
    if (resetDiagnostics) this.transport.reset()
    return ++this.generation
  }
  async signIn(): Promise<CloudAccount> {
    if (this.credentialRequest) throw new Error('A Google credential request is already in progress.')
    this.automaticRestoreBlocked = undefined
    // An explicit switch replaces the remembered account, even if cancelled.
    if (this.remembered && !this.remembered.clear()) throw new Error('Could not clear the remembered account.')
    return this.connect(() => this.requestCredentialOnce())
  }

  needsCredentialRenewal(): boolean {
    return Boolean(this.token && this.canRestore() && this.credentialExpiresAt !== null &&
      this.credentialExpiresAt <= Date.now())
  }

  requiresReconnect(): boolean {
    return Boolean(this.remembered?.read() && (!this.account || !this.token || this.needsCredentialRenewal()))
  }

  /** Reuse an in-memory credential only for retrying a failed read of the same remembered account. */
  private retryCredential(expected: string): string | undefined {
    if (this.userId !== expected || (!this.lastAccountFailure && !this.token?.startsWith('tf1a.')) || this.account ||
      (this.credentialExpiresAt !== null && this.credentialExpiresAt <= Date.now())) return undefined
    return this.token
  }

  /** Explicit user gesture; verify the same remembered subject and preserve backup consent. */
  async reconnect(): Promise<CloudAccount> {
    const expected = this.remembered?.read()
    if (!expected) return this.signIn()
    if (this.credentialRequest || this.restoring) throw new Error('A Google credential request is already in progress.')
    this.automaticRestoreBlocked = undefined
    const retry = this.retryCredential(expected)
    return this.connect(async () => {
      if (retry) return retry
      try { return await this.requestCredentialOnce() }
      catch (error) {
        if (!(error instanceof SessionUnavailable) && this.remembered?.read() === expected) this.automaticRestoreBlocked = error instanceof Error ? error.message : 'Google sign-in failed.'
        throw error
      }
    }, expected)
  }

  private requestCredentialOnce(owner?: string): Promise<string> {
    if (this.credentialRequest) {
      if (owner && this.credentialRequest.owner === owner) return this.credentialRequest.promise
      return Promise.reject(new Error('A Google credential request is already in progress.'))
    }
    if (owner && !this.identity.requestAutomaticCredential) return Promise.reject(new Error('Automatic Google sign-in is unavailable.'))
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
        this.automaticRestoreBlocked = error instanceof Error ? error.message : 'Automatic Google sign-in failed.'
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

  accountEpoch(): number { return this.generation }

  rememberedUserId(): string | null { return this.remembered?.read() ?? null }

  canRestore(): boolean {
    return Boolean(this.remembered?.read() && this.identity.requestAutomaticCredential)
  }

  restore(signal?: AbortSignal): Promise<CloudAccount | undefined> {
    if (signal?.aborted) return Promise.reject(signal.reason)
    if (this.restoring) return this.restoring
    if (this.account && this.token) return Promise.resolve(this.account)
    const expected = this.remembered?.read()
    if (!expected || !this.identity.requestAutomaticCredential) return Promise.resolve(undefined)
    if (this.automaticRestoreBlocked) return Promise.reject(new Error('Reconnect in Profile. Last automatic sign-in: ' + this.automaticRestoreBlocked))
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

  private async connect(credentialProvider: () => Promise<string>, expected?: string, signal?: AbortSignal): Promise<CloudAccount> {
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
      if (this.remembered && !this.remembered.write(account.userId)) throw new Error('Could not remember this account on the device.')
      this.automaticRestoreBlocked = undefined
      return account
    } catch (error) {
      if (generation === this.generation) {
        if (error instanceof SessionUnavailable && error.status === 410) {
          await this.signOut().catch(() => undefined)
          throw new Error('This Track Forge account is being deleted.', { cause: error })
        }
        if (error instanceof SessionUnavailable) this.lastAccountFailure = { route: 'session', status: error.status }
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
      throw error
    }
  }

  private canReuseFailedCredential(expected: string | undefined, error: unknown, signal?: AbortSignal): boolean {
    if (expected === undefined || this.remembered?.read() !== expected) return false
    if (signal?.aborted) return Boolean(this.token?.startsWith('tf1a.'))
    return error instanceof TemporaryAccountFailure
  }

  async signOut(): Promise<void> {
    this.advanceGeneration(true)
    this.lastAccountFailure = undefined
    this.restoring = undefined
    this.token = undefined
    this.userId = undefined
    this.account = undefined
    this.credentialExpiresAt = null
    this.lastCredentialMs = null
    this.lastInventoryReadAt = null
    this.lastInventoryReadMs = null
    this.automaticRestoreBlocked = undefined
    if (this.credentialRequest) delete this.credentialRequest.owner
    const cleared = !this.remembered || this.remembered.clear()
    await this.identity.clearCredentialState()
    if (!cleared) throw new Error('Could not remove the remembered account from this device.')
  }

  async refresh(signal?: AbortSignal, allowCredentialRequest = true): Promise<CloudAccount> {
    signal?.throwIfAborted()
    if (!allowCredentialRequest && (!this.token || this.needsCredentialRenewal() || this.restoring)) {
      throw new Error('Google account needs reconnection. Open Profile to reconnect.')
    }
    if (this.needsCredentialRenewal() && !this.restoring) {
      this.token = undefined
      this.account = undefined
      this.lastInventoryReadAt = null
    }
    if (this.restoring || !this.token) {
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
    if (this.mode === true) return this.request('session', undefined, signal)
    if (this.mode !== 'discover' || (this.account && !this.account.authOnly)) return this.request('inventory', undefined, signal)
    const generation = this.generation
    const session = await this.request('session', undefined, signal)
    signal?.throwIfAborted()
    if (generation !== this.generation) throw new Error('Account changed.')
    if (!session.inventoryEnabled) return session
    return this.request('inventory', undefined, signal)
  }
  snapshot() { return this.account }
  initialize(legacy?: QuestLedger) { return this.request('initialize', legacy ? { legacy } : {}) }
  recordActivity(activity: CasualActivity, signal?: AbortSignal) { return this.request('activity', { ...activity, economyProtocol: 1 }, signal) }
  claim(claim: QuestClaim) { return this.request('claim', claim) }
  async paint(car: CarId, choice: PaintChoice) {
    return this.request('paint', { car, choice, expectedRevision: this.revision() })
  }
  acknowledgeRacerCard(week: number) { return this.request('card-reveal', { week }) }
  async equipOutfit(car: CarId, outfitId: string, revealWeek?: number) {
    return this.request('outfit', { car, outfitId, expectedRevision: this.revision(), ...(revealWeek === undefined ? {} : { revealWeek }) })
  }
  async backupTrack(content: string): Promise<CloudTrackRevision> {
    if (content.length > 2_000_000) throw new Error('Track backup is too large.')
    return this.trackRequest('backup', { method: 'POST', body: content,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' } },
      async (response, userId) => decodeTrackRevision(await response.json(), userId))
  }

  async listTrackBackups(cursor?: string): Promise<CloudTrackPage> {
    if (cursor && cursor.length > 8192) throw new Error('Invalid track backup cursor.')
    return this.trackRequest('library' + (cursor ? '?' + new URLSearchParams({ cursor }) : ''), { method: 'GET' },
      async (response, userId) => {
        const value: unknown = await response.json()
        if (!object(value) || !Array.isArray(value.items) || value.items.length > 25 ||
            (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 8192))) {
          throw new Error('Invalid cloud track library.')
        }
        return { items: value.items.map(item => decodeTrackRevision(item, userId)),
          ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
      })
  }

  async restoreTrackBackup(trackId: string, revision: string): Promise<string> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new Error('Invalid cloud track revision.')
    return this.trackRequest('backup?' + new URLSearchParams({ trackId, revision }), { method: 'GET' },
      async response => {
        const content = await response.text()
        if (content.length > 2_000_000) throw new Error('Track backup is too large.')
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
        const actual = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
        if (actual !== revision) throw new Error('Cloud track checksum does not match.')
        return content
      })
  }

  async listPersonal(kind: PersonalSyncKind, cursor?: string, signal?: AbortSignal): Promise<PersonalSyncPage> {
    return this.personalRequest(kind, cursor ? { cursor } : {}, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 25 || (value.cursor !== undefined && typeof value.cursor !== 'string')) throw new Error('Invalid sync page.')
      return { items: value.items.map(decodePersonalItem), ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
    }, signal)
  }

  async findPublicTrack(localTrackId: string): Promise<PublicTrackListing | null> {
    if (!localTrackId.trim() || localTrackId.length > 128) throw new Error('Invalid local track ID.')
    return this.accountRequest('tracks/public?' + new URLSearchParams({ localTrackId }), { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 1) throw new Error('Invalid publication status.')
      if (!value.items.length) return null
      const listing = decodePublicTrack(value.items[0])
      if (!listing.isOwner) throw new Error('Invalid publication owner.')
      return listing
    })
  }

  async publishPublicTrack(localTrackId: string, content: string, policyVersion: string): Promise<PublicTrackListing> {
    if (typeof localTrackId !== 'string' || !localTrackId.trim() || localTrackId.length > 128) throw new Error('Invalid local track ID.')
    if (policyVersion !== COMMUNITY_POLICY_VERSION) throw new Error('Accept the current community rules before publishing.')
    validatePublicTrackContent(content)
    const generation = this.generation
    const owner = this.account?.userId
    const expectedRevision = await personalHash(content)
    if (generation !== this.generation || this.account?.userId !== owner) throw new Error('Account changed.')
    return this.accountRequest('tracks/public', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ localTrackId, content, policyVersion }) }, async response => {
      const listing = decodePublicTrack(await response.json())
      if (listing.revision !== expectedRevision) throw new Error('Published track checksum does not match.')
      return listing
    })
  }

  async unpublishPublicTrack(trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new Error('Invalid public track ID.')
    await this.accountRequest('tracks/public/' + encodeURIComponent(trackId), { method: 'DELETE' }, async response => {
      if (response.status !== 204 && response.status !== 200) throw new Error('Invalid unpublish acknowledgement.')
      if (response.status === 200) {
        const body: unknown = await response.json()
        if (!object(body) || body.accepted !== true) throw new Error('Invalid unpublish acknowledgement.')
      }
    })
  }

  issueRankedRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.issueProofSession(input, false, signal)
  }

  issueOwnedGhostRace(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket> {
    return this.issueProofSession(input, true, signal)
  }

  private async issueProofSession(input: RankedRaceRequest, owned: boolean, signal?: AbortSignal): Promise<RankedRaceTicket> {
    const request = rankedRequest(input)
    const accountEpoch = this.generation
    const path = owned ? 'ghost-verification/sessions' : 'ranked/sessions'
    return this.accountRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(request) }, async (response, owner) => ({
      session: decodeRankedSession(await response.json(), request), owner, accountEpoch,
      ...(owned ? { scope: 'owned' as const } : {}),
    }), signal)
  }

  submitRankedRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.submitProofSession(ticket, controls, false, signal)
  }

  submitOwnedGhostRace(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt> {
    return this.submitProofSession(ticket, controls, true, signal)
  }

  private async submitProofSession(ticket: RankedRaceTicket, controls: readonly ReplayControl[], owned: boolean, signal?: AbortSignal): Promise<RankedRaceReceipt> {
    if ((ticket.scope === 'owned') !== owned) throw new Error('Race proof scope changed.')
    if (ticket.owner !== this.account?.userId || ticket.accountEpoch !== this.generation) throw new Error('Account changed.')
    signal?.throwIfAborted()
    const raw = encodeRankedProof(ticket.session, controls)
    const path = owned ? 'ghost-verification/sessions/' : 'ranked/sessions/'
    return this.accountRequest(path + ticket.session.sessionId + '/proof',
      { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: raw },
      async response => decodeRankedReceipt(await response.json()), signal)
  }

  async listPublicTracks(cursor?: string, sort: PublicTrackSort = 'new', search = '', filters: PublicTrackFilters = {}): Promise<PublicTrackPage> {
    if (cursor !== undefined && (typeof cursor !== 'string' || cursor.length > 8192)) throw new Error('Invalid public track cursor.')
    if (search.length > 128) throw new Error('Search is too long.')
    const params = publicTrackSearchParams(cursor, sort, search, filters)
    if (filters.creatorOf !== undefined) {
      if (!isDigest(filters.creatorOf)) throw new Error('Invalid creator circuit.')
      params.set('creatorOf', filters.creatorOf)
    }
    for (const tag of filters.tag ?? []) {
      if (!isTrackTag(tag)) throw new Error('Invalid public track tag filter.')
      params.append('tag', tag)
    }
    if ((filters.tag?.length ?? 0) > 3) throw new Error('Too many public track tag filters.')
    const query = params.size ? '?' + params : ''
    return this.accountRequest('tracks/public' + query, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 50 ||
          (value.cursor !== undefined && (typeof value.cursor !== 'string' || value.cursor.length > 8192))) throw new Error('Invalid public track page.')
      if (filters.creatorOf !== undefined && value.creatorOf !== filters.creatorOf) throw new Error('Creator browsing requires an updated community service.')
      return { items: value.items.map(decodePublicTrack), ...(typeof value.cursor === 'string' && value.cursor ? { cursor: value.cursor } : {}) }
    })
  }

  async votePublicTrack(trackId: string, revision: string, value: PublicTrackVote): Promise<PublicTrackListing> {
    if (!isDigest(trackId) || !isDigest(revision) || (value !== -1 && value !== 0 && value !== 1)) throw new Error('Invalid public vote.')
    return this.accountRequest('tracks/public/' + trackId + '/vote', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ revision, value }) }, async response => {
      const listing = decodePublicTrack(await response.json())
      if (listing.trackId !== trackId || listing.revision !== revision || listing.isOwner || listing.myVote !== value) throw new Error('Invalid vote acknowledgement.')
      return listing
    })
  }

  async reportPublicTrack(trackId: string, revision: string, kind: CommunityReportKind, reason: CommunityReportReason): Promise<void> {
    if (!isDigest(trackId) || !isDigest(revision)) throw new Error('Invalid public track.')
    await this.communityAction('tracks/public/' + trackId + '/report', 'POST', { revision, kind, reason })
  }
  async blockPublicCreator(trackId: string): Promise<void> {
    if (!isDigest(trackId)) throw new Error('Invalid public track.')
    await this.communityAction('tracks/public/' + trackId + '/block-creator', 'POST')
  }
  async unblockPublicCreator(creatorKey: string): Promise<void> {
    if (!isDigest(creatorKey)) throw new Error('Invalid creator.')
    await this.communityAction('community/blocked/' + creatorKey, 'DELETE')
  }
  async listBlockedCreators(): Promise<readonly BlockedCreator[]> {
    return this.accountRequest('community/blocked', { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      if (!object(value) || !Array.isArray(value.items) || value.items.length > 200) throw new Error('Invalid blocked creators list.')
      return value.items.map((item: unknown) => {
        if (!object(item) || !isDigest(item.key) || typeof item.name !== 'string' || !item.name || item.name.length > 128) throw new Error('Invalid blocked creator.')
        return { key: item.key, name: item.name }
      })
    })
  }
  private async communityAction(path: string, method: 'POST' | 'DELETE', body?: object): Promise<void> {
    await this.accountRequest(path, { method, ...(body ? {
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    } : {}) }, async response => {
      if (response.status !== 204) throw new Error('Invalid community action acknowledgement.')
    })
  }

  async downloadPublicTrack(trackId: string): Promise<DownloadedPublicTrack> {
    if (!isDigest(trackId)) throw new Error('Invalid public track ID.')
    return this.accountRequest('tracks/public/' + encodeURIComponent(trackId), { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      const listing = decodePublicTrack(value)
      if (listing.isOwner) throw new Error('You cannot download your own publication.')
      if (!object(value) || listing.trackId !== trackId || typeof value.content !== 'string' ||
          value.content.length > 2_000_000 || await personalHash(value.content) !== listing.revision) {
        throw new Error('Public track checksum does not match.')
      }
      return { ...listing, content: value.content }
    })
  }
  async uploadPersonal(kind: PersonalSyncKind, key: string, content: string, signal?: AbortSignal, baseHash?: string | null): Promise<PersonalSyncItem> {
    return this.personalRequest(kind, {}, { method: 'POST', body: JSON.stringify({ key, content, ...(baseHash === undefined ? {} : { baseHash }) }), headers: { 'Content-Type': 'application/json' } }, async response => decodePersonalItem(await response.json()), signal)
  }
  async downloadPersonal(kind: PersonalSyncKind, id: string, signal?: AbortSignal): Promise<PersonalSyncItem & { content: string }> {
    return this.personalRequest(kind, { id }, { method: 'GET' }, async response => {
      const value: unknown = await response.json()
      const item = decodePersonalItem(value)
      if (!object(value) || typeof value.content !== 'string' || value.content.length > 6_000_000 || item.id !== id || await personalHash(value.content) !== item.hash) throw new Error('Corrupted personal sync content.')
      return { ...item, content: value.content }
    }, signal)
  }
  private personalRequest<T>(kind: PersonalSyncKind, query: Record<string, string>, init: RequestInit, decode: (response: Response) => Promise<T>, signal?: AbortSignal) {
    if (kind !== 'track' && !this.account?.personalRecordsAllowed) throw new Error('Record synchronization is disabled.')
    return this.trackRequest('personal-sync?' + new URLSearchParams({ kind, ...query }), init, decode, true, signal)
  }
  async inbox(before?: string, signal?: AbortSignal, unreadOnly = false): Promise<InboxPage> {
    if (!this.account?.inboxAllowed) throw new Error('Inbox unavailable.')
    return this.accountRequest('inbox?' + new URLSearchParams({ v: '2', ...(this.account.trackChallengesAllowed ? { challenges: '1' } : {}), ...(this.account.friendsAllowed ? { friends: '1' } : {}), ...(before ? { before } : {}), ...(unreadOnly ? { unreadOnly: '1' } : {}) }), { method: 'GET' }, async response => {
      const page = decodeInboxPage(await response.json())
      if (!page) throw new Error('Invalid inbox response.')
      return page
    }, signal)
  }

  async friends(signal?: AbortSignal): Promise<readonly Friend[]> {
    if (!this.account?.friendsAllowed) throw new Error('Friends unavailable.')
    return this.accountRequest('friends', { method: 'GET' }, async response => {
      const items = decodeFriends(await response.json())
      if (!items) throw new Error('Invalid friends response.')
      return items
    }, signal)
  }

  async findFriend(name: string, signal?: AbortSignal): Promise<string> {
    if (!normalizeDisplayName(name)) throw new Error('Enter an exact player name.')
    return this.friendRequest({ action: 'find', name }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || typeof result.name !== 'string' || normalizeDisplayName(result.name) !== result.name)
        throw new Error('Invalid player lookup.')
      return result.name
    }, signal)
  }

  async creatorFriend(trackId: string, request = false, signal?: AbortSignal): Promise<Friend | null> {
    if (!isDigest(trackId)) throw new Error('Invalid public track.')
    return this.friendRequest({ action: request ? 'creator-request' : 'creator-status', trackId }, async response => {
      const result: unknown = await response.json()
      if (!object(result)) throw new Error('Invalid creator friendship.')
      if (result.friend === null && !request) return null
      const friend = decodeFriend(result.friend)
      if (!friend) throw new Error('Invalid creator friendship.')
      return friend
    }, signal)
  }

  async requestFriend(name: string, signal?: AbortSignal): Promise<void> {
    if (!normalizeDisplayName(name)) throw new Error('Enter an exact player name.')
    await this.friendMutation({ action: 'request', name }, signal)
  }

  async actOnFriend(id: string, action: FriendAction, signal?: AbortSignal): Promise<void> {
    if (!relationshipId(id)) throw new Error('Invalid friendship.')
    await this.friendMutation({ action, id }, signal)
  }

  private async friendMutation(body: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    await this.friendRequest(body, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.accepted !== true) throw new Error('Invalid friend acknowledgement.')
    }, signal)
  }

  private friendRequest<T>(body: Record<string, unknown>, decode: (response: Response) => Promise<T>, signal?: AbortSignal): Promise<T> {
    if (!this.account?.friendsAllowed) throw new Error('Friends unavailable.')
    return this.accountRequest('friends', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, decode, signal)
  }

  async sendTrackChallenge(recipient: string, content: string, policyVersion: string, signal?: AbortSignal): Promise<void> {
    if (!relationshipId(recipient) || policyVersion !== COMMUNITY_POLICY_VERSION) throw new Error('Enter a player name and accept the community rules.')
    validatePublicTrackContent(content)
    await this.trackChallengeMutation('inbox/challenges', { recipient, content, policyVersion }, signal)
  }

  async downloadTrackChallenge(id: string, revision: string, signal?: AbortSignal): Promise<string> {
    if (!this.account?.trackChallengesAllowed || !inboxId(id) || !isDigest(revision)) throw new Error('Track challenge unavailable.')
    return this.accountRequest('inbox/challenges/' + encodeURIComponent(id), { method: 'GET' }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || typeof result.content !== 'string') throw new Error('Invalid challenge response.')
      validatePublicTrackContent(result.content)
      if (await personalHash(result.content) !== revision) throw new Error('Challenge track changed.')
      return result.content
    }, signal)
  }

  async blockChallengeSender(id: string, signal?: AbortSignal): Promise<void> {
    if (!inboxId(id)) throw new Error('Invalid challenge.')
    await this.trackChallengeMutation('inbox/challenges/' + encodeURIComponent(id), { action: 'block' }, signal)
  }

  async reportChallengeSender(id: string, reason: CommunityReportReason, signal?: AbortSignal): Promise<void> {
    if (!inboxId(id)) throw new Error('Invalid challenge.')
    await this.trackChallengeMutation('inbox/challenges/' + encodeURIComponent(id), { action: 'report', reason }, signal)
  }

  private async trackChallengeMutation(path: string, body: Record<string, unknown>, signal?: AbortSignal): Promise<void> {
    if (!this.account?.trackChallengesAllowed) throw new Error('Track challenges unavailable.')
    await this.accountRequest(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.accepted !== true) throw new Error('Invalid challenge acknowledgement.')
    }, signal)
  }

  async claimInboxGift(id: string, signal?: AbortSignal): Promise<PaintTransaction | undefined> {
    const transaction = await this.accountRequest('inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id, action: 'claim' }) }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.claimed !== true) throw new Error('Invalid gift acknowledgement.')
      // Older deployed APIs acknowledge the claim without returning its receipt.
      if (!('transaction' in result)) return undefined
      const receipt = decodePaintTransaction(result.transaction)
      if (!receipt || receipt.type !== 'inbox-gift' || !receipt.sourceId.startsWith('inbox:') || receipt.id !== 'paint:' + receipt.sourceId) throw new Error('Invalid gift receipt.')
      return receipt
    }, signal)
    // Refresh the wallet projection from the server after the atomic claim.
    await this.refresh(signal, false)
    return transaction
  }

  async markInboxRead(id: string, signal?: AbortSignal): Promise<void> {
    if (!this.account?.inboxAllowed) throw new Error('Inbox unavailable.')
    await this.accountRequest('inbox', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) }, async response => {
      const result: unknown = await response.json()
      if (!object(result) || result.read !== true) throw new Error('Invalid inbox acknowledgement.')
    }, signal)
  }

  async paintHistory(before?: number, signal?: AbortSignal): Promise<PaintHistoryPage> {
    if (before !== undefined && (!Number.isSafeInteger(before) || before < 2)) throw new Error('Invalid history cursor.')
    if (!this.account?.progress) throw new Error('Paint inventory unavailable.')
    return this.accountRequest('paint-history' + (before === undefined ? '' : '?before=' + before), { method: 'GET' }, async response => {
      const page = decodePaintHistory(await response.json())
      if (!page || (before !== undefined && page.items.some(item => item.sequence >= before))) throw new Error('Invalid paint history.')
      return page
    }, signal)
  }

  private async trackRequest<T>(path: string, init: RequestInit,
    decode: (response: Response, userId: string) => Promise<T>, personal = false, signal?: AbortSignal): Promise<T> {
    if (!this.account?.trackBackupsAllowed) throw new Error('Cloud track backup is unavailable. Refresh your account.')
    return this.accountRequest((personal ? '' : 'tracks/') + path, init, decode, signal)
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

  cupLeaderboard(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) {
    return this.cupBoardRequest(board, difficulty, { method: 'GET' }, signal, week)
  }

  cupRank(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupRankResponse> {
    const query = new URLSearchParams({ board, difficulty, ...(week === undefined ? {} : { week: String(week) }), response: 'rank' })
    return this.accountRequest('cup-leaderboard?' + query, { method: 'GET' }, async response => {
      const body: unknown = await response.json()
      const rank = decodeCupRankResponse(body)
      if (rank) return rank
      // Pre-rank-only APIs ignore the response selector and return the full board.
      const legacy = decodeCupLeaderboard(body)
      if (!legacy || legacy.ranking !== CUP_RANKING) throw new Error('Invalid Cup rank response.')
      if (legacy.personalBest === null) return { ranking: CUP_RANKING, rank: null }
      if (legacy.personalRank !== undefined && legacy.personalRank !== null) return { ranking: CUP_RANKING, rank: legacy.personalRank }
      const mine = legacy.entries.find(entry => entry.mine)
      if (!mine) throw new Error('Cup rank is unavailable from this API version.')
      return { ranking: CUP_RANKING, rank: legacy.entries.filter(entry => entry.timeMs < mine.timeMs).length + 1 }
    }, signal)
  }

  weeklyLeaderGhost(week: number, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null> {
    const query = new URLSearchParams({ board: 'weekly-v2', difficulty: 'normal', week: String(week), response: 'leader-ghost' })
    return this.accountRequest('cup-leaderboard?' + query, { method: 'GET' }, async response => {
      const body: unknown = await response.json()
      if (!object(body) || !('leader' in body)) throw new Error('Weekly ghost response is invalid. Update the API.')
      if (body.leader === null) return null
      const leader = decodeWeeklyLeaderGhost(body.leader, week)
      if (!leader) throw new Error('The leaderboard ghost is invalid.')
      return leader
    }, signal)
  }

  async moderateCupEntry(board: CupBoardContext, target: CupEntryModeration,
    action: { readonly type: 'block' } | { readonly type: 'report'; readonly kind: 'cup-entry' | 'creator'; readonly reason: CommunityReportReason }): Promise<void> {
    if (!isDigest(target.entryId) || !isDigest(target.revision)) throw new Error('Invalid Cup entry.')
    const query = new URLSearchParams({ board: board.board, difficulty: board.difficulty, ...(board.week === undefined ? {} : { week: String(board.week) }) })
    await this.communityAction('cup-leaderboard?' + query, 'POST', { ...target, action: action.type,
      ...(action.type === 'report' ? { kind: action.kind, reason: action.reason } : {}) })
  }

  publishCupResult(run: CupSubmission, name: string, signal?: AbortSignal, ghosts?: readonly WeeklyRoundGhost[]) {
    return this.cupBoardRequest(run.board, run.difficulty, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'publish', policyVersion: COMMUNITY_POLICY_VERSION, run, name, ...(ghosts ? { ghosts } : {}) }) }, signal, run.week, 'publish')
  }

  withdrawCupResult(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number) {
    return this.cupBoardRequest(board, difficulty, { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'withdraw' }) }, signal, week, 'withdraw')
  }

  claimWeeklyCupReward(week: number, _difficulty: DifficultyId, signal?: AbortSignal) {
    return this.cupBoardRequest('weekly-v2', 'normal', { method: 'POST',
      headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'claim-reward' }) }, signal, week, 'claim-reward')
  }

  private cupBoardRequest(board: CupBoard, difficulty: DifficultyId, init: RequestInit, signal?: AbortSignal, week?: number): Promise<CupLeaderboard>
  private cupBoardRequest(board: CupBoard, difficulty: DifficultyId, init: RequestInit, signal: AbortSignal | undefined, week: number | undefined,
    mutationAction: CupMutationAction): Promise<CupMutationResult>
  private cupBoardRequest(board: CupBoard, difficulty: DifficultyId, init: RequestInit, signal?: AbortSignal, week?: number,
    mutationAction?: CupMutationAction): Promise<CupMutationResult> {
    const query = new URLSearchParams({ board, difficulty, ...(week === undefined ? {} : { week: String(week) }),
      ...(mutationAction ? { response: 'ack' } : {}) })
    return this.accountRequest('cup-leaderboard?' + query, init, async response => {
      const body: unknown = await response.json()
      const acknowledgement = mutationAction ? decodeCupMutationAcknowledgement(body, mutationAction) : undefined
      if (acknowledgement) return acknowledgement
      if (object(body) && 'accepted' in body) {
        throw new Error(mutationAction ? 'Invalid Cup mutation acknowledgement.' : 'Invalid Cup leaderboard.')
      }
      const result = decodeCupLeaderboard(body)
      if (!result) throw new Error('Invalid Cup leaderboard.')
      return result
    }, signal)
  }

  private async accountRequest<T>(path: string, init: RequestInit,
    decode: (response: Response, userId: string) => Promise<T>, signal?: AbortSignal): Promise<T> {
    signal?.throwIfAborted()
    const account = this.account
    const token = this.token
    const generation = this.generation
    if (!account || !token || this.restoring || this.needsCredentialRenewal()) throw new Error('Cloud account unavailable. Reconnect in Profile.')
    const result = await this.authenticatedRequest(path, init, token, generation, response => decode(response, account.userId), signal)
    signal?.throwIfAborted()
    if (generation !== this.generation || this.account?.userId !== account.userId) throw new Error('Account changed.')
    return result
  }

  private async authenticatedRequest<T>(path: string, init: RequestInit, token: string, generation: number,
    decode: (response: Response) => Promise<T>, signal?: AbortSignal): Promise<T> {
    const accountRoute = path === 'session' || path === 'inventory' ? path : undefined
    try {
      const headers = { ...init.headers, Authorization: 'Bearer ' + token }
      const result = await this.transport.send(path, { ...init, headers },
        decode, [signal, this.accountAbort.signal], path === 'initialize' ? async response => {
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
      if (!(error instanceof CloudHttpError)) throw error
      if (accountRoute) this.lastAccountFailure = { route: accountRoute, status: error.status }
      if (error.status === 410) {
        await this.signOut().catch(() => undefined)
        throw new Error('This Track Forge account is being deleted.', { cause: error })
      }
      if (error.category === 'authentication') {
        this.token = undefined
        this.userId = undefined
        this.account = undefined
        this.credentialExpiresAt = null
        this.lastInventoryReadAt = null
        if (token.startsWith('tf1a.')) this.automaticRestoreBlocked = 'Device session expired or revoked.'
        this.advanceGeneration()
        throw new ExpiredCredential('Google sign-in expired. Reconnect before retrying.', { cause: error })
      }
      // Ranked session conflicts belong to the proof protocol, not inventory.
      // Preserve typed HTTP and decoding failures so callers can distinguish
      // a retryable claim conflict from a malformed server response.
      if (preserveProtocolError(path)) throw error
      if (error.category === 'conflict') {
        this.lastInventoryReadAt = null
        throw new Error('Cloud inventory or snapshot changed (409). Refresh before retrying.', { cause: error })
      }
      if (accountRoute && ['network', 'timeout', 'throttled', 'server', 'not-found'].includes(error.category)) {
        const detail = accountFailureDetail(error)
        throw new TemporaryAccountFailure('Cloud server temporarily unavailable (' + accountRoute + '; ' + detail + ').', { cause: error })
      }
      // Preserve the validated domain error for callers; diagnostics contain only
      // the safe error category, not the exception message or response body.
      if (exposesDomainError(path, error)) throw error.cause
      throw error
    }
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

  private async request(action: string, body?: unknown, signal?: AbortSignal): Promise<CloudAccount> {
    signal?.throwIfAborted()
    if (!this.allowsAction(action)) throw new Error('Cloud inventory is disabled in the authentication preview.')
    const token = this.token
    const generation = this.generation
    const sequence = ++this.sequence
    if (!token) throw new Error('Sign in to access cloud progression.')
    const started = Date.now()
    const { value, userId, progress, transaction } = await this.authenticatedRequest(action, {
      method: body === undefined ? 'GET' : 'POST',
      ...(body === undefined ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }),
    }, token, generation, async response => {
      return decodeAccountResponse(response, action, () => this.userId)
    }, signal)
    signal?.throwIfAborted()
    if (generation !== this.generation) throw new Error('Account changed.')
    const previous = this.account?.progress
    if (sequence < this.acceptedSequence || (previous && (!progress || progress.revision < previous.revision))) {
      throw new Error('Stale cloud inventory response. Refresh before retrying.')
    }
    this.acceptedSequence = sequence
    this.userId = userId
    this.account = buildCloudAccount(action, this.mode === 'discover', { value, userId, progress, transaction })
    if (action === 'inventory' || (action === 'session' && !this.account.inventoryEnabled)) this.lastAccountFailure = undefined
    // An accepted mutation also contains a complete authoritative inventory.
    this.lastInventoryReadAt = Date.now()
    if (body === undefined) this.lastInventoryReadMs = Math.max(0, Date.now() - started)
    return this.account
  }
}

function preserveProtocolError(path: string): boolean {
  return path === 'ranked/sessions' || path.startsWith('ranked/sessions/') || ['profile/name/ensure', 'profile/name'].includes(path)
}

function accountFailureDetail(error: CloudHttpError): string {
  return error.status !== null ? 'HTTP ' + error.status : error.category === 'timeout' ? 'timeout' : 'network error'
}

function exposesDomainError(path: string, error: CloudHttpError): boolean {
  return (error.category === 'invalid-payload' || (path === 'initialize' && error.category === 'denied')) && error.cause instanceof Error
}

function publicTrackSearchParams(cursor: string | undefined, sort: PublicTrackSort, search: string, filters: PublicTrackFilters): URLSearchParams {
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries({ cursor, sort: sort === 'top' ? sort : undefined, q: search.trim(), environment: filters.environment, duration: filters.duration })) {
    if (value) params.set(key, value)
  }
  return params
}

function enabledAccountFlags<K extends keyof CloudAccount>(value: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, true>> {
  const flags: Partial<Record<K, true>> = {}
  for (const key of keys) if (value[key] === true) flags[key] = true
  return flags
}

function buildCloudAccount(action: string, discover: boolean, { value, userId, progress, transaction }: Awaited<ReturnType<typeof decodeAccountResponse>>): CloudAccount {
  const common = enabledAccountFlags(value, ['inboxAllowed', 'trackChallengesAllowed', 'friendsAllowed', 'accountDeletionAllowed'])
  const inventory = action === 'session' ? {} : enabledAccountFlags(value, ['featureLab', 'trackBackupsAllowed', 'rankedRacingAllowed', 'personalRecordsAllowed'])
  const legacy = action !== 'session' && !progress ? enabledAccountFlags(value, ['legacyImportAllowed']) : {}
  const session = action === 'session' ? { authOnly: true, ...(discover ? enabledAccountFlags(value, ['inventoryEnabled']) : {}) } : {}
  return { userId, progress, ...common, ...inventory, ...legacy, ...session, ...(transaction ? { transaction } : {}) }
}

async function decodeAccountResponse(response: Response, action: string, readExpectedUserId: () => string | undefined) {
  const value: unknown = await response.json()
  if (!object(value) || typeof value.userId !== 'string' || !value.userId || !('progress' in value)) {
    throw new Error('Invalid cloud account response.')
  }
  const expectedUserId = readExpectedUserId()
  if (expectedUserId && expectedUserId !== value.userId) throw new Error('Cloud account changed.')
  if (action === 'session' && (value.authOnly !== true || value.progress !== null)) throw new Error('Invalid authentication preview response.')
  if (action !== 'session' && value.authOnly === true) throw new Error('Invalid cloud inventory response.')
  const progress = decodeProgress(value.progress)
  if (progress === undefined) throw new Error('Invalid cloud inventory response.')
  const transaction = decodeAccountTransaction(value.transaction, action, progress)
  return { value, userId: value.userId, progress, transaction }
}

function decodeAccountTransaction(raw: unknown, action: string, progress: CloudProgress | null): PaintTransaction | undefined {
  if (raw === undefined) return undefined
  const transaction = decodePaintTransaction(raw)
  const expectedType = action === 'claim' ? 'quest-reward' : action === 'paint' ? 'paint-purchase' : undefined
  if (!transaction || !progress || transaction.type !== expectedType) throw new Error('Invalid cloud paint transaction.')
  return transaction
}

/** Credential Manager itself may outlive the boot budget. Ignore late results. */
function abortableCredential<T>(pending: Promise<T>, signal?: AbortSignal): Promise<T> {
  if (!signal) return pending
  return new Promise((resolve, reject) => {
    const abort = () => reject(signal.reason)
    signal.addEventListener('abort', abort, { once: true })
    if (signal.aborted) abort()
    void pending.then(value => {
      signal.removeEventListener('abort', abort)
      resolve(value)
    }, error => {
      signal.removeEventListener('abort', abort)
      reject(error)
    })
  })
}

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function personalHash(content: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}
function validatePublicTrackContent(content: string): void {
  if (typeof content !== 'string' || !content.trim() || content.length > 2_000_000) throw new Error('Invalid public track content.')
}
interface PublicTrackWire extends Record<string, unknown> {
  readonly trackId: string
  readonly revision: string
  readonly name: string
  readonly author: string
  readonly publishedAt: number
  readonly isOwner: boolean
}

function isPublicTrackWire(value: unknown): value is PublicTrackWire {
  return object(value) && isDigest(value.trackId) && isDigest(value.revision) &&
    typeof value.name === 'string' && Boolean(value.name.trim()) && value.name.length <= 128 &&
    typeof value.author === 'string' && Boolean(value.author.trim()) && value.author.length <= 64 &&
    typeof value.publishedAt === 'number' && Number.isSafeInteger(value.publishedAt) && value.publishedAt >= 0 &&
    typeof value.isOwner === 'boolean'
}

function isPublicTrackVote(value: unknown): value is PublicTrackVote {
  return value === -1 || value === 0 || value === 1
}

function decodePublicVoteData(value: PublicTrackWire): { readonly score: number; readonly myVote: PublicTrackVote } {
  const score = value.score ?? 0
  const myVote = value.myVote ?? 0
  if (typeof score !== 'number' || !Number.isSafeInteger(score) || !isPublicTrackVote(myVote)) {
    throw new Error('Invalid public vote data.')
  }
  return { score, myVote }
}

function decodePublicTrackDiscovery(value: PublicTrackWire): Pick<PublicTrackListing, 'shortCode' | 'ghostTime' | 'tags'> {
  const shortCode = value.shortCode
  if (shortCode !== undefined && !isTrackShortCode(shortCode)) throw new Error('Invalid public track discovery metadata.')
  const ghostTime = value.ghostTime
  if (ghostTime !== undefined && (typeof ghostTime !== 'number' || !Number.isFinite(ghostTime) || ghostTime <= 0)) {
    throw new Error('Invalid public track discovery metadata.')
  }
  const tags = decodePublicTrackTags(value.tags)
  return { ...(typeof shortCode === 'string' ? { shortCode } : {}), ...(typeof ghostTime === 'number' ? { ghostTime } : {}),
    ...(tags ? { tags } : {}) }
}

function decodePublicTrackTags(value: unknown): readonly TrackTagId[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length > 3) throw new Error('Invalid public track discovery metadata.')
  const tags: TrackTagId[] = []
  for (const candidate of value) {
    if (!isTrackTag(candidate) || tags.includes(candidate)) throw new Error('Invalid public track discovery metadata.')
    tags.push(candidate)
  }
  return tags
}

function decodePublicTrack(value: unknown): PublicTrackListing {
  if (!isPublicTrackWire(value)) throw new Error('Invalid public track listing.')
  const { score, myVote } = decodePublicVoteData(value)
  const preview = decodeCatalogPreview(value.preview)
  const discovery = decodePublicTrackDiscovery(value)
  return { trackId: value.trackId, revision: value.revision, name: value.name, author: value.author,
    publishedAt: value.publishedAt, isOwner: value.isOwner, score, myVote, ...(preview ? { preview } : {}), ...discovery }
}
function decodePersonalItem(value: unknown): PersonalSyncItem {
  if (!object(value) || !isDigest(value.id) || !isDigest(value.hash) || typeof value.key !== 'string' ||
      !value.key || value.key.length > 512 || typeof value.createdAt !== 'number' || !Number.isSafeInteger(value.createdAt)) throw new Error('Invalid sync item.')
  return { id: value.id, key: value.key, hash: value.hash, createdAt: value.createdAt }
}
function isDigest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) }

function decodeTrackRevision(value: unknown, userId: string): CloudTrackRevision {
  if (!object(value) || value.userId !== userId || value.kind !== 'private-track-revision' ||
      !isDigest(value.trackId) || !isDigest(value.revision) || value.id !== value.revision ||
      typeof value.name !== 'string' || !value.name.trim() || value.name.length > 128 ||
      typeof value.createdAt !== 'number' || !Number.isSafeInteger(value.createdAt) || value.createdAt < 0 ||
      typeof value.bytes !== 'number' || !Number.isSafeInteger(value.bytes) || value.bytes < 1 || value.bytes > 6_000_000) {
    throw new Error('Invalid cloud track revision.')
  }
  return { trackId: value.trackId, revision: value.revision, name: value.name, createdAt: value.createdAt, bytes: value.bytes }
}

function validPeriod(value: unknown, period: QuestPeriod): boolean {
  if (!object(value) || !Number.isSafeInteger(value.id) || !object(value.counts) ||
      !Array.isArray(value.claimed) || !Array.isArray(value.builtTracks)) return false
  const counts = value.counts
  return QUEST_KINDS.every(kind => {
    const count = counts[kind]
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= QUEST_RULES[kind][period].target
  }) && value.claimed.every(reward => QUEST_REWARDS.some(candidate => candidate === reward)) &&
    value.builtTracks.every(track => typeof track === 'string')
}

function validOwnedOutfits(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_COLLECTIBLE_OUTFITS &&
    value.every(isCollectibleOutfit) && new Set(value).size === value.length
}

function validProgressRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

/** Treat the server snapshot as untrusted wire data; never replace local storage. */
function decodeProgress(value: unknown): CloudProgress | null | undefined {
  if (value === null) return null
  if (!object(value) || !object(value.ledger) || !validOwnedOutfits(value.ownedOutfits) ||
      !validProgressRevision(value.revision) || typeof value.legacyImported !== 'boolean') return undefined
  const ledger = value.ledger
  const inventory = decodePaintInventory(ledger.inventory)
  if (ledger.version !== 3 || !inventory || ledger.balance !== paintTotal(inventory) ||
      !validPeriod(ledger.daily, 'daily') || !validPeriod(ledger.weekly, 'weekly')) return undefined
  if (ledger.paintGarage !== undefined && !decodePaintGarage(ledger.paintGarage)) return undefined
  const equipped = object(value.equippedOutfits) ? value.equippedOutfits as OutfitSelection : undefined
  const cards = value.racerCards === undefined ? [] : decodeRacerCardAwards(value.racerCards)
  if (value.vintageSkin !== undefined && !isVintageSkinState(value.vintageSkin)) return undefined
  const ownedOutfits: string[] = value.ownedOutfits
  if (!cards || cards.some(card => !ownedOutfits.includes(awardOutfit(card)))) return undefined
  const avatarRewards = value.avatarRewards === undefined ? [] : decodeAvatarRewards(value.avatarRewards, ownedOutfits)
  if (!avatarRewards) return undefined
  return { ledger: ledger as unknown as QuestLedger, ownedOutfits,
    ...(cards.length ? { racerCards: cards } : {}),
    ...(avatarRewards.length ? { avatarRewards } : {}),
    equippedOutfits: defaultOutfitSelections(equipped, value.ownedOutfits),
    ...(isVintageSkinState(value.vintageSkin) ? { vintageSkin: value.vintageSkin } : {}),
    revision: value.revision, legacyImported: value.legacyImported }
}
