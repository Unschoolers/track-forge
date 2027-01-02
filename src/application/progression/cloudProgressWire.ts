import type { CloudAccountIdentity } from './cloudAccountAccess'
import { decodeSeasonBackgroundAwards, type SeasonBackgroundAward } from '@/domain/progression/seasonBackground'
import { PASS_NAME } from '@/domain/gameBrand'
import { decodeSeasonRehearsal } from './cloudRehearsal'
import type { VerifiedCupRival } from '@/domain/race/verifiedCupRival'
import { decodeForgeProgress, FORGE_SPIN_BATCH_SIZE, type ForgeProgress, type ForgeSpin } from '@/domain/progression/forgePass'
import { decodeSeasonDefinition, validateSeason, winterSeason, type SeasonDefinition } from '@/domain/progression/seasonDefinition'
import { decodeSeasonPasses, decodeSpinRequest, decodeSpinBatchRequest, type SeasonPass } from '@/domain/progression/seasonProgress'
import { confirmWheelBatchReceipts, confirmWheelReceipt } from '@/domain/progression/forgePassReceipt'
import type { AccountChoice, AccountChoiceComparison } from '@/domain/progression/accountChoice'
import { decodeAccountKind } from './accountKind'
import type { VehicleSkinId } from '@/domain/progression/vehicleSkinId'
import { decodeSkinOwnership, type StudioSkinOwnership } from '@/domain/progression/vehicleOwnership'
import { profileAvatarOptions } from '@/domain/progression/profileAvatars'
import type { GiftHistoryPage, GiftView } from '@/domain/progression/giftWire'
import type { ProgressionHistory } from '@/domain/progression/progressionHistory'
import type { CareerRaceDiagnostics } from './driverRaceJournal'
import { WEEKLY_CUP_XP } from '@/domain/progression/weeklyCupXp'
import { inboxId } from '@/domain/progression/inboxChallengeOrigin'
import type { CareerRaceStart, CareerRaceFinish, CareerRaceReceipt } from './driverRaceTransport'
import { decodeDriverProgress, type DriverProgressSnapshot } from '@/domain/progression/driverXp'
import { validRetirement, type InboxTrackRetirement } from '@/application/library/inboxTrackRetirements'
import type { RankedRaceRequest, RankedRaceTicket, RankedRaceReceipt } from './rankedRaceTransport'
import type { ReplayControl } from '@/domain/race/replayContract'
import type { DriftPublicationProof } from '@/domain/race/driftPublicationProof'
import { validDriftRules } from '@/domain/race/driftRules'
import type { InboxBadge, InboxPage } from '@/domain/progression/inbox'
import { decodeLiveEvents, decodeLiveEventProgress } from '@/domain/progression/liveEventProgress'
export { decodeLiveEventProgress } from '@/domain/progression/liveEventProgress'
import type { LiveEventProgress } from '@/domain/progression/liveChallenge'
import type { Friend, FriendAction } from '@/domain/progression/friends'
import type { AvatarReward } from '@/domain/progression/seasonalFeature'
import { decodeAvatarRewards } from '@/domain/progression/seasonalQuest'
import { COMMUNITY_POLICY_VERSION, type BlockedCreator, type CommunityReportKind, type CommunityReportReason } from '@/domain/community/publicContentPolicy'
import type { VintageSkinState } from '@/domain/progression/vehicleSkins'
import { awardOutfit, decodeRacerCardAwards, type RacerCardAward } from '@/domain/progression/racerCards'
import type { WeeklyCupConfiguration } from '@/domain/race/weeklyCupConfiguration'
import type { RemoteCupCourse } from '@/domain/race/remoteCupCourse'
import type { WeeklyLeaderGhost, WeeklyRoundGhost } from '@/domain/race/weeklyCupGhost'
import { decodeCatalogPreview, type TrackCatalogPreview } from '@/domain/track/catalogPreview'
import { isTrackShortCode, normalizeTrackTags, type TrackTagId } from '@/domain/track/trackDiscovery'
import type { RewardIntegrity, WeeklyRewardSubmission } from '@/domain/progression/rewards'
import type { CarId, DifficultyId, DriftRules, RouteKind } from '@/domain/model'
import { isCarId } from '@/domain/carId'
import type { ChampionshipRoster, ChampionshipStandings } from '@/domain/race/seasonChampionship'
import type { CupBoard, CupEntryModeration, CupLeaderboard, CupRankResponse, CupSubmission, SoloFixedCupBoard } from '@/domain/race/cupLeaderboard'
import type { DeviceSessionDiagnostics } from './deviceSession'
import { decodeShopWallet, type ShopWallet } from '@/domain/progression/shopWallet'
import type { BillingClient } from './billingClient'
import type { ShopClient } from './shopClient'
import type { CloudHttpDiagnostics } from './cloudHttp'
import { decodePaintTransaction, paintConversionSourceId, type PaintHistoryPage, type PaintTransaction } from '@/domain/progression/paintTransaction'
import { decodePaintGarage, decodePaintInventory, isPaintColor, isPaintConversionBatchCount, PAINT_CONVERSION_COST, paintTotal, type PaintColor, type PaintChoice } from '@/domain/progression/carPaint'
import { canonicalOwnedOutfits, canonicalOutfit, defaultOutfitSelections, isCollectibleOutfit, MAX_COLLECTIBLE_OUTFITS, type OutfitSelection } from '@/domain/progression/outfits'
import { validFeaturedProgress } from '@/domain/progression/featuredQuests'
import { QUEST_KINDS, LEGACY_REWARDS, QUEST_RULES, type QuestPeriod, type QuestClaim, type QuestLedger, type QuestEvent } from '@/domain/progression/quests'

export interface CloudProgress {
  readonly backgroundAwards?: readonly SeasonBackgroundAward[]
  readonly selectedBackgroundId?: string | null
  readonly forgePass?: ForgeProgress
  readonly seasonPasses?: readonly SeasonPass[]
  readonly profileAvatarId?: string | null
  readonly driverProgress?: DriverProgressSnapshot
  readonly ledger: QuestLedger
  readonly shop?: ShopWallet
  readonly featuredPaintCar?: CarId
  readonly racerCards?: readonly RacerCardAward[]
  readonly avatarRewards?: readonly AvatarReward[]
  readonly ownedOutfits: readonly string[]
  readonly equippedOutfits: OutfitSelection
  readonly vintageSkin?: VintageSkinState
  readonly monsterTruckSkin?: VintageSkinState
  readonly sleighSkin?: VintageSkinState
  readonly studioSkins?: StudioSkinOwnership
  readonly revision: number
  readonly legacyImported: boolean
}
export interface CloudAccount extends CloudAccountIdentity {
  readonly currentSeason?: SeasonDefinition
  readonly billingAvailable?: true
  readonly premiumAvailable?: true
  readonly rehearsalAvailable?: true
  readonly acceptedCommunityPolicyVersion?: string
  readonly cupPracticeAllowed?: boolean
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

/** The durable paint receipt outlives the event's progress row. */
export interface LiveEventClaim { readonly event: LiveEventProgress | undefined; readonly transaction: PaintTransaction }

export interface CupBoardContext { readonly board: CupBoard; readonly difficulty: DifficultyId; readonly week?: number }
export type CupMutationAction = 'publish' | 'withdraw' | 'claim-reward'
export interface CupMutationAcknowledgement {
  readonly accepted: true
  readonly action: CupMutationAction
  readonly weeklyReward?: string
  /** Confirmed total completion XP for this Cup, not a new delta on every retry. */
  readonly cupXp?: number
}
export type CupMutationResult = CupLeaderboard | CupMutationAcknowledgement

export function decodeCupMutationAcknowledgement(value: unknown, action: CupMutationAction): CupMutationAcknowledgement | undefined {
  if (!object(value) || value.accepted !== true || value.action !== action) return undefined
  if (value.cupXp !== undefined && (action !== 'publish' || value.cupXp !== WEEKLY_CUP_XP.Common)) return undefined
  if (action === 'claim-reward') {
    if (typeof value.weeklyReward !== 'string' || !/^(blue|red|green|yellow):(world-cup-racer|podium-racer|s1-(common|rare|super-rare|legendary))$/.test(value.weeklyReward)) return undefined
    return { accepted: true, action, weeklyReward: value.weeklyReward }
  }
  return value.weeklyReward === undefined ? { accepted: true, action,
    ...(value.cupXp === WEEKLY_CUP_XP.Common ? { cupXp: value.cupXp } : {}) } : undefined
}
export function isCupMutationAcknowledgement(value: unknown, action: CupMutationAction): value is CupMutationAcknowledgement {
  return decodeCupMutationAcknowledgement(value, action) !== undefined
}
/** Supplies authenticated account sessions; provider credentials stay in adapters. */
export interface PlayerAuthenticationPort {
  readonly emailOnly?: boolean
  requestEmailCode?(email: string): Promise<{ challengeId: string }>
  verifyEmailCodeCredential?(challengeId: string, code: string, owner?: string, token?: string, existingOnly?: boolean): Promise<string>
  sessionDiagnostics?(): DeviceSessionDiagnostics
  hasGuestRecovery?(): Promise<boolean>
  forgetGuestCredential?(): Promise<void>
  recoverLinkedGuestCredential?(owner: string): Promise<string>
  requestGuestCredential?(): Promise<string>
  linkGuestCredential?(owner: string, token: string): Promise<string>
  chooseGuestAccountCredential?(owner: string, token: string, choice: AccountChoice, comparison: AccountChoiceComparison): Promise<string>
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
  readonly routeKind?: RouteKind
  readonly drift?: DriftRules
  readonly tags?: readonly TrackTagId[]
}
export interface PublicTrackFilters {
  readonly kind?: 'all' | 'race' | 'drift'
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
export interface PersonalSyncItem { readonly id: string; readonly key: string; readonly hash: string; readonly createdAt: number; readonly drift?: true }
export type PersonalSyncWrite = string | null | { readonly baseHash: string | null; readonly drift: true }
export interface ReceivedReplayReference { readonly messageId: string; readonly hash: string }
export interface PersonalSyncRetirement { readonly key: string; readonly sourceHash: string; readonly retirement: InboxTrackRetirement; readonly migrated?: true; readonly replay?: ReceivedReplayReference }
export interface PersonalSyncPage {
  readonly items: readonly PersonalSyncItem[]
  readonly cursor?: string
  readonly retirements?: readonly PersonalSyncRetirement[]
  readonly driftTrackSync?: 1
}
export type CloudSyncProgress = (fraction: number, phase: string) => void

export type PersonalSyncDownloadReason = 'newVersion' | 'pendingWrite' | 'explicitRecovery' | 'reconciliationMissing' | 'reconciliationChanged' | 'ghostComparison'
export interface PersonalSyncKindDiagnostics {
  listed: number
  metadataPages: number
  payloadDownloads: number
  payloadChars: number
  skippedSeen: number
  skippedReconciled: number
  kindCheckpointHit: boolean
  restored: number
  unchangedMerges: number
  unverifiedMerges: number
  trackNotRestored: number
  uploaded: number
  conflicts: number
  downloadReasons: Record<PersonalSyncDownloadReason, number>
}
export interface PersonalSyncDiagnostics {
  status: 'running' | 'completed' | 'failed'
  explicit: boolean
  recoverMissing: boolean
  manifestSeen: number
  reconciliationProofs: number
  checkpointWrites: number
  retirementRows: number
  pinnedTracks: number
  receivedReplayDownloads: number
  kinds: Record<PersonalSyncKind, PersonalSyncKindDiagnostics>
}

export interface CloudSyncInfo {
  readonly careerRaceDiagnostics?: CareerRaceDiagnostics | null
  readonly personalSyncDiagnostics?: PersonalSyncDiagnostics | null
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

export type GiftClaimResult = { readonly gift: GiftView; readonly inventoryRefreshFailed: boolean }

export type VehicleSkinCatalogItem = { id: VehicleSkinId; label: string }

export interface CloudProgressPort {
  readonly soloDrift?: import('./soloDriftTransport').SoloDriftClient
  readonly pushNotifications?: import('./pushNotificationPreferences').PushNotificationPreferencesPort
  readonly billing?: (Pick<BillingClient, 'offers' | 'buy' | 'recover'> & Partial<Pick<BillingClient, 'view' | 'resume'>>) | undefined
  readonly shop?: ShopClient
  recordDrivingTime?(owner: import('./drivingTimeRecorder').DrivingOwner,
    minutes: readonly import('./drivingTimeRecorder').DrivingMinute[]): Promise<void>
  syncRacerDialogue?(racerId: string, entries: readonly import('@/domain/dialogue/memory').DialogueMemory[]): Promise<readonly import('@/domain/dialogue/memory').DialogueMemory[]>
  readonly emailOnly?: boolean
  requestEmailCode?(email: string): Promise<{ challengeId: string }>
  verifyEmailCode?(challengeId: string, code: string, secureGuest: boolean): Promise<CloudAccount>
  subscribeRehearsal?(listener: () => void): () => void
  rehearsalKey?(): string | undefined
  startSeasonRehearsal?(): Promise<CloudAccount>
  advanceSeasonRehearsal?(): Promise<CloudAccount>
  closeSeasonRehearsal?(): Promise<CloudAccount>
  arcade?(): Promise<import('../playground/arcadeClient').ArcadeClient>
  vehicleSkinCatalog?(signal?: AbortSignal): Promise<readonly VehicleSkinCatalogItem[]>
  equipProfileAvatar?(avatarId: string | null): Promise<CloudAccount>
  equipSeasonBackground?(seasonId: string | null): Promise<CloudAccount>
  acceptCommunityPolicy?(): Promise<void>
  issueOwnedGhostRace?(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket>
  submitOwnedGhostRace?(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt>
  issueRankedRace?(input: RankedRaceRequest, signal?: AbortSignal): Promise<RankedRaceTicket>
  submitRankedRace?(ticket: RankedRaceTicket, controls: readonly ReplayControl[], signal?: AbortSignal): Promise<RankedRaceReceipt>
  findPublicTrack?(localTrackId: string): Promise<PublicTrackListing | null>
  publishPublicTrack?(localTrackId: string, content: string, policyVersion: string,
    driftProof?: DriftPublicationProof): Promise<PublicTrackListing>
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
  seasonChampionship?(signal?: AbortSignal, roster?: ChampionshipRoster): Promise<ChampionshipStandings>
  cupLeaderboard?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupLeaderboard>
  cupRank?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupRankResponse>
  moderateCupEntry?(board: CupBoardContext, target: CupEntryModeration,
    action: { readonly type: 'block' } | { readonly type: 'report'; readonly kind: 'cup-entry' | 'creator'; readonly reason: CommunityReportReason }): Promise<void>

  publishCupResult?(run: CupSubmission, name: string, signal?: AbortSignal, ghosts?: readonly WeeklyRoundGhost[], cupRevision?: string): Promise<CupMutationResult>

  officialCupAttempt?(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>
  cupPractice?(body: Record<string, unknown>, signal?: AbortSignal): Promise<unknown>
  weeklyCupConfiguration?(week: number, signal?: AbortSignal): Promise<WeeklyCupConfiguration>
  currentWeeklyCupConfiguration?(signal?: AbortSignal): Promise<WeeklyCupConfiguration>
  verifiedCupLeaderRound?(week: number, round: number, projection?: string, signal?: AbortSignal, rival?: VerifiedCupRival): Promise<unknown>
  weeklyCupCourse?(week: number, revision: string, trackId: string, signal?: AbortSignal): Promise<RemoteCupCourse>
  weeklyLeaderGhost?(week: number, signal?: AbortSignal, configuration?: WeeklyCupConfiguration): Promise<WeeklyLeaderGhost | null>
  fixedCupLeaderGhost?(board: SoloFixedCupBoard, signal?: AbortSignal): Promise<WeeklyLeaderGhost | null>
  withdrawCupResult?(board: CupBoard, difficulty: DifficultyId, signal?: AbortSignal, week?: number): Promise<CupMutationResult>
  claimWeeklyCupReward?(week: number, difficulty: DifficultyId, signal?: AbortSignal): Promise<CupMutationResult>
  inbox?(before?: string, signal?: AbortSignal, unreadOnly?: boolean): Promise<InboxPage>
  inboxBadge?(signal?: AbortSignal): Promise<InboxBadge>
  friends?(signal?: AbortSignal): Promise<readonly Friend[]>
  findFriend?(name: string, signal?: AbortSignal): Promise<string>
  requestFriend?(name: string, signal?: AbortSignal): Promise<void>
  creatorFriend?(trackId: string, request?: boolean, signal?: AbortSignal): Promise<Friend | null>
  actOnFriend?(id: string, action: FriendAction, signal?: AbortSignal): Promise<void>
  replyTrackChallenge?(id: string, content: string, reaction?: import('@/domain/progression/trackChallenge').RaceReaction, signal?: AbortSignal, operation?: { readonly operationId: string; readonly policyVersion: string }): Promise<void>
  sendTrackChallenge?(recipient: string, content: string, policyVersion: string, signal?: AbortSignal): Promise<void>
  downloadTrackChallenge?(id: string, revision: string, signal?: AbortSignal): Promise<string>
  blockChallengeSender?(id: string, signal?: AbortSignal): Promise<void>
  reportChallengeSender?(id: string, reason: CommunityReportReason, signal?: AbortSignal): Promise<void>
  gifts?(cursor?: string, signal?: AbortSignal): Promise<GiftHistoryPage>
  claimGift?(key: string, signal?: AbortSignal): Promise<GiftClaimResult>
  claimInboxGift?(id: string, signal?: AbortSignal): Promise<PaintTransaction | undefined>
  markInboxRead?(id: string, signal?: AbortSignal): Promise<void>
  paintHistory?(before?: number, signal?: AbortSignal): Promise<PaintHistoryPage>
  progressionHistory?(signal?: AbortSignal): Promise<ProgressionHistory>
  needsRefresh?(): boolean
  needsCredentialRenewal?(): boolean
  requiresReconnect?(): boolean
  reconnect?(): Promise<CloudAccount>
  connectionDiagnostics?(): CloudConnectionDiagnostics
  listPersonal?(kind: PersonalSyncKind, cursor?: string, signal?: AbortSignal): Promise<PersonalSyncPage>
  uploadPersonal?(kind: PersonalSyncKind, key: string, content: string, signal?: AbortSignal, write?: PersonalSyncWrite): Promise<PersonalSyncItem>
  downloadPersonal?(kind: PersonalSyncKind, id: string, signal?: AbortSignal, key?: string): Promise<PersonalSyncItem & { content: string }>
  downloadReceivedReplay?(reference: ReceivedReplayReference, signal?: AbortSignal): Promise<string>
  recordActivity?(activity: CasualActivity, signal?: AbortSignal): Promise<CloudAccount>
  spinForgeWheel?(spin: ForgeSpin): Promise<CloudAccount>
  spinForgeWheelBatch?(spins: readonly ForgeSpin[]): Promise<CloudAccount>
  liveEvents?(signal?: AbortSignal): Promise<readonly LiveEventProgress[]>
  claimLiveEvent?(eventId: string, signal?: AbortSignal): Promise<LiveEventClaim>
  backupTrack?(content: string): Promise<CloudTrackRevision>
  listTrackBackups?(cursor?: string): Promise<CloudTrackPage>
  restoreTrackBackup?(trackId: string, revision: string): Promise<string>
  restore?(signal?: AbortSignal): Promise<CloudAccount | undefined>
  canRestore?(): boolean
  rememberedUserId?(): string | null
  accountEpoch?(): number
  hasGuestRecovery?(): Promise<boolean>
  forgetGuest?(): Promise<void>
  recoverLinkedGuest?(): Promise<CloudAccount>
  startGuest?(): Promise<CloudAccount>
  linkGuest?(): Promise<CloudAccount>
  chooseGuestAccount?(choice: AccountChoice, comparison: AccountChoiceComparison): Promise<CloudAccount>
  signIn(): Promise<CloudAccount>
  refresh(signal?: AbortSignal, allowCredentialRequest?: boolean): Promise<CloudAccount>
  initialize(legacy?: QuestLedger): Promise<CloudAccount>
  acknowledgeRacerCard?(week: number): Promise<CloudAccount>
  equipOutfit(car: CarId, outfitId: string, revealWeek?: number): Promise<CloudAccount>
  snapshot(): CloudAccount | undefined
  claim(claim: QuestClaim): Promise<CloudAccount>
  claimDriverLevel?(level: number): Promise<CloudAccount>
  startCareerRace?(setup: CareerRaceStart, signal?: AbortSignal): Promise<string>
  finishCareerRace?(finish: CareerRaceFinish): Promise<CareerRaceReceipt>
  readCareerReceipt?(raceId: string): Promise<CareerRaceReceipt>
  paint(car: CarId, choice: PaintChoice): Promise<CloudAccount>
  convertPaint?(car: CarId, color: PaintColor, batches?: number): Promise<CloudAccount>
  signOut(): Promise<void>
}

function enabledAccountFlags<K extends keyof CloudAccount>(value: Record<string, unknown>, keys: readonly K[]): Partial<Record<K, true>> {
  const flags: Partial<Record<K, true>> = {}
  for (const key of keys) if (value[key] === true) flags[key] = true
  return flags
}

export function buildCloudAccount(action: string, discover: boolean, { value, userId, accountKind, progress, transaction, rehearsal }: Awaited<ReturnType<typeof decodeAccountResponse>>): CloudAccount {
  const common = enabledAccountFlags(value, ['inboxAllowed', 'trackChallengesAllowed', 'friendsAllowed', 'accountDeletionAllowed', 'billingAvailable', 'premiumAvailable'])
  const inventory = action === 'session' ? {} : enabledAccountFlags(value, ['cupPracticeAllowed', 'trackBackupsAllowed', 'rankedRacingAllowed', 'personalRecordsAllowed'])
  const legacy = action !== 'session' && !progress ? enabledAccountFlags(value, ['legacyImportAllowed']) : {}
  const session = action === 'session' ? { authOnly: true, ...(discover ? enabledAccountFlags(value, ['inventoryEnabled']) : {}) } : {}
  return { userId, accountKind, progress, ...common, ...inventory, ...legacy, ...session,
    ...(value.ownerPremium === true ? { ownerPremium: true as const } : {}),
    ...(value.rehearsalAvailable === true ? { rehearsalAvailable: true as const } : {}),
    ...(value.currentSeason === undefined ? {} : { currentSeason: readCurrentSeason(value.currentSeason) }),
    ...(rehearsal ? { rehearsal } : {}),
    ...(action !== 'session' && value.cupPracticeAllowed === undefined && value.featureLab === true ? { cupPracticeAllowed: true } : {}),
    ...(value.acceptedCommunityPolicyVersion === COMMUNITY_POLICY_VERSION ? { acceptedCommunityPolicyVersion: COMMUNITY_POLICY_VERSION } : {}),
    ...(transaction ? { transaction } : {}) }
}

function decodeAccountEnvelope(value: unknown, action: string, expectedUserId: string | undefined) {
  if (!object(value) || typeof value.userId !== 'string' || !value.userId || !('progress' in value)) {
    throw new Error('Invalid cloud account response.')
  }
  const accountKind = decodeAccountKind(value.userId, value.accountKind)
  if (!accountKind) throw new Error('Invalid cloud account identity.')
  if (expectedUserId && expectedUserId !== value.userId) throw new Error('Cloud account changed.')
  if (action === 'session' && (value.authOnly !== true || value.progress !== null)) throw new Error('Invalid authentication preview response.')
  if (action !== 'session' && value.authOnly === true) throw new Error('Invalid cloud inventory response.')
  return { value, userId: value.userId, accountKind }
}

function readCurrentSeason(raw: unknown): SeasonDefinition {
  const season = decodeSeasonDefinition(raw)
  if (!season || season.id === winterSeason.id || validateSeason(season).length) throw new Error('Invalid current season.')
  return season
}

function decodeRehearsalMetadata(value: Record<string, unknown>) {
  const rehearsal = value.rehearsal === undefined ? undefined : decodeSeasonRehearsal(value.rehearsal)
  if (value.rehearsal !== undefined && (!rehearsal || value.ownerPremium !== true)) throw new Error('Invalid season rehearsal response.')
  if (value.ownerPremium !== undefined && value.ownerPremium !== true) throw new Error('Invalid season rehearsal response.')
  if (value.rehearsalAvailable !== undefined && value.rehearsalAvailable !== true) throw new Error('Invalid season rehearsal response.')
  return rehearsal
}

function passForSpin(seasonId: string, progress: CloudProgress | null) {
  if (seasonId === winterSeason.id) return { progress: progress?.forgePass, season: winterSeason }
  const pass = progress?.seasonPasses?.find(item => item.season.id === seasonId)
  if (!pass) throw new Error('Missing season pass for wheel receipt.')
  return pass
}

function decodeAccountReceipt(value: Record<string, unknown>, action: string, body: unknown, progress: CloudProgress | null) {
  const transaction = decodeAccountTransaction(value.transaction, action, progress)
  if (action === 'forge-pass/spin') {
    const spin = decodeSpinRequest(body)
    if (!spin) throw new Error('Invalid season spin request.')
    const pass = passForSpin(spin.seasonId, progress)
    confirmWheelReceipt(spin, pass.progress, transaction, pass.season)
  }
  if (action === 'forge-pass/spin-batch') validateWheelBatch(body, value.transactions, progress)
  if (action === 'paint-convert') validateConversionAcknowledgement(body, progress, transaction)
  if (action === 'season-background') validateBackgroundAcknowledgement(body, progress)
  return transaction
}

export async function decodeAccountResponse(response: Response, action: string, readExpectedUserId: () => string | undefined, requestBody?: unknown) {
  const { value, userId, accountKind } = decodeAccountEnvelope(await response.json(), action, readExpectedUserId())
  const rehearsal = decodeRehearsalMetadata(value)
  const currentSeason = value.currentSeason === undefined ? undefined : readCurrentSeason(value.currentSeason)
  const progress = decodeProgress(value.progress, Boolean(rehearsal))
  const pinned = progress?.seasonPasses?.find(pass => pass.season.id === currentSeason?.id)
  if (pinned && JSON.stringify(pinned.season) !== JSON.stringify(currentSeason)) throw new Error('Conflicting season definition.')
  if (progress === undefined || (rehearsal && (accountKind !== 'registered' || !progress?.forgePass?.rehearsal))) {
    throw new Error('Invalid cloud inventory response.')
  }
  const transaction = decodeAccountReceipt(value, action, requestBody, progress)
  return { value, userId, accountKind, progress, transaction, rehearsal }
}

function validateBackgroundAcknowledgement(body: unknown, progress: CloudProgress | null): void {
  if (!object(body) || !progress || progress.selectedBackgroundId !== body.backgroundId ||
      (body.backgroundId !== null && typeof body.backgroundId !== 'string')) {
    throw new Error('Season background selection was not confirmed.')
  }
}

function validateWheelBatch(body: unknown, raw: unknown, progress: CloudProgress | null): void {
  if (!object(body) || !Array.isArray(raw) || raw.length !== FORGE_SPIN_BATCH_SIZE) throw new Error(`Invalid ${PASS_NAME} batch receipt.`)
  const spins = decodeSpinBatchRequest(body.spins)
  const first = spins?.[0]
  if (!first) throw new Error(`Invalid ${PASS_NAME} batch request.`)
  const pass = passForSpin(first.seasonId, progress)
  const transactions = raw.map(decodePaintTransaction)
  if (transactions.some(item => item === null)) throw new Error(`Invalid ${PASS_NAME} batch receipt.`)
  confirmWheelBatchReceipts(spins, pass.progress, transactions as PaintTransaction[], pass.season)
}

function validateConversionAcknowledgement(body: unknown, progress: CloudProgress | null, transaction: PaintTransaction | undefined): void {
  if (!object(body) || !isCarId(body.car) || !isPaintColor(body.color) || typeof body.expectedRevision !== 'number') {
    throw new Error('Invalid paint conversion request context.')
  }
  const batches = body.batches === undefined ? 1 : body.batches
  if (!isPaintConversionBatchCount(batches) || body.expectedCost !== PAINT_CONVERSION_COST * batches) {
    throw new Error('Invalid paint conversion request context.')
  }
  const sourceId = paintConversionSourceId(body.car, body.color, body.expectedRevision, batches)
  if (!progress || progress.revision <= body.expectedRevision || transaction?.sourceId !== sourceId || transaction.id !== `paint:${sourceId}`) {
    throw new Error('Cloud paint conversion receipt does not match the confirmed exchange.')
  }
}

function decodeAccountTransaction(raw: unknown, action: string, progress: CloudProgress | null): PaintTransaction | undefined {
  if (raw === undefined && action !== 'paint-convert' && action !== 'driver-claim') return undefined
  const transaction = decodePaintTransaction(raw)
  const expectedType = new Map([
    ['claim', 'quest-reward'], ['paint', 'paint-purchase'], ['paint-convert', 'paint-conversion'],
    ['driver-claim', 'driver-level-reward'], ['forge-pass/spin', 'live-event-reward'],
  ]).get(action)
  if (!transaction || !progress || transaction.type !== expectedType) throw new Error('Invalid cloud paint transaction.')
  return transaction
}

export function decodeLiveEventClaim(raw: unknown, eventId: string, allowRehearsal = false) {
  if (!object(raw)) throw new Error('Invalid live event claim response.')
  const event = decodeLiveEventProgress(raw.event)
  const transaction = decodePaintTransaction(raw.transaction)
  const progress = decodeProgress(raw.progress, allowRehearsal)
  if (allowRehearsal && !progress?.forgePass?.rehearsal) throw new Error('Invalid rehearsal event progress.')
  if (transaction?.type !== 'live-event-reward' || !progress ||
      transaction.sourceId !== `event:${eventId}` || transaction.id !== `paint:event:${eventId}`) {
    throw new Error('Invalid live event claim receipt.')
  }
  // A retry can recover a durable transaction after the server prunes expired events.
  if ('event' in raw && (!event || event.id !== eventId || !event.claimed || event.count !== event.challenge.target ||
      transaction.delta[event.challenge.rewardColor] !== event.challenge.rewardCount)) {
    throw new Error('Invalid live event claim receipt.')
  }
  return { event: event ?? undefined, transaction, progress }
}

export function decodeLiveEventList(value: unknown): readonly LiveEventProgress[] {
  const events = decodeLiveEvents(value)
  if (!events) throw new Error('Invalid live event response.')
  return events
}

export function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export async function personalHash(content: string): Promise<string> {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(content))
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('')
}
export const MAX_PUBLIC_TRACK_CONTENT_CHARS = 2_000_000

export function validatePublicTrackContent(content: string): void {
  if (typeof content !== 'string' || !content.trim() || content.length > MAX_PUBLIC_TRACK_CONTENT_CHARS) throw new Error('Invalid public track content.')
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
  const tags = normalizeTrackTags(value)
  if (!tags) throw new Error('Invalid public track discovery metadata.')
  return tags
}

function decodePublicTrackDiscipline({ routeKind, drift }: PublicTrackWire): Pick<PublicTrackListing, 'routeKind' | 'drift'> {
  if (routeKind === undefined && drift === undefined) return {}
  if (routeKind !== 'circuit' && routeKind !== 'point-to-point') throw new Error('Invalid public track route.')
  if (drift === undefined) return { routeKind }
  if (!object(drift) || typeof drift.seconds !== 'number' || typeof drift.laps !== 'number') throw new Error('Invalid public Drift rules.')
  const rules = { seconds: drift.seconds, laps: drift.laps }
  if (!validDriftRules(rules, routeKind)) throw new Error('Invalid public Drift rules.')
  return { routeKind, drift: rules }
}

export function decodePublicTrack(value: unknown): PublicTrackListing {
  if (!isPublicTrackWire(value)) throw new Error('Invalid public track listing.')
  const { score, myVote } = decodePublicVoteData(value)
  const preview = decodeCatalogPreview(value.preview)
  const discovery = decodePublicTrackDiscovery(value)
  return { trackId: value.trackId, revision: value.revision, name: value.name, author: value.author,
    publishedAt: value.publishedAt, isOwner: value.isOwner, score, myVote, ...(preview ? { preview } : {}), ...discovery,
    ...decodePublicTrackDiscipline(value) }
}
export function decodePersonalItem(value: unknown): PersonalSyncItem {
  if (!object(value) || !isDigest(value.id) || !isDigest(value.hash) || typeof value.key !== 'string' ||
      !value.key || value.key.length > 512 || typeof value.createdAt !== 'number' || !Number.isSafeInteger(value.createdAt)) throw new Error('Invalid sync item.')
  if (value.drift !== undefined && value.drift !== true) throw new Error('Invalid private sync track type.')
  return { id: value.id, key: value.key, hash: value.hash, createdAt: value.createdAt, ...(value.drift ? { drift: true } : {}) }
}
export function isDigest(value: unknown): value is string { return typeof value === 'string' && /^[a-f0-9]{64}$/.test(value) }

export function decodeTrackRevision(value: unknown, userId: string): CloudTrackRevision {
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
  if (!object(value) || typeof value.id !== 'number' || !Number.isSafeInteger(value.id) || !object(value.counts) ||
      !Array.isArray(value.claimed) || !Array.isArray(value.builtTracks)) return false
  const counts = value.counts
  return validFeaturedProgress(value.featured, period, value.id) && QUEST_KINDS.every(kind => {
    const count = counts[kind]
    return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 && count <= QUEST_RULES[kind][period].target
  }) && value.claimed.every(reward => LEGACY_REWARDS.some(candidate => candidate === reward)) &&
    value.builtTracks.every(track => typeof track === 'string')
}

function validOwnedOutfits(value: unknown): value is string[] {
  return Array.isArray(value) && value.length <= MAX_COLLECTIBLE_OUTFITS &&
    value.every(isCollectibleOutfit) && new Set(value).size === value.length
}

function validProgressRevision(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 1
}

function validQuestLedger(ledger: Record<string, unknown>): boolean {
  const inventory = decodePaintInventory(ledger.inventory)
  return ledger.version === 3 && Boolean(inventory && ledger.balance === paintTotal(inventory)) &&
    validPeriod(ledger.daily, 'daily') && validPeriod(ledger.weekly, 'weekly') &&
    (ledger.paintGarage === undefined || Boolean(decodePaintGarage(ledger.paintGarage)))
}

function decodeOptionalProgressMetadata(value: Record<string, unknown>): Pick<CloudProgress, 'driverProgress' | 'featuredPaintCar' | 'vintageSkin' | 'monsterTruckSkin' | 'sleighSkin' | 'studioSkins' | 'shop'> | undefined {
  const ownership = decodeSkinOwnership(value)
  const shop = decodeShopWallet(value.shop)
  if (!ownership || !shop) return undefined
  const featured = value.featuredPaintCar
  if (featured !== undefined && !isCarId(featured)) return undefined
  const driverProgress = value.driverProgress === undefined ? undefined : decodeDriverProgress(value.driverProgress)
  if (value.driverProgress !== undefined && !driverProgress) return undefined
  return { ...ownership, shop, ...(driverProgress ? { driverProgress } : {}), ...(featured === undefined ? {} : { featuredPaintCar: featured }) }
}

/** Treat the server snapshot as untrusted wire data; never replace local storage. */
function validProfileSelection(value: unknown, options: Parameters<typeof profileAvatarOptions>[0]): boolean {
  return value === undefined || value === null || (typeof value === 'string' && profileAvatarOptions(options).some(option => option.id === value))
}

function decodeProfileCollections(value: Record<string, unknown>, ownedOutfits: string[], rawOwned: string[]) {
  const cards = value.racerCards === undefined ? [] : decodeRacerCardAwards(value.racerCards)
  if (!cards || cards.some(card => !ownedOutfits.includes(awardOutfit(card)))) return undefined
  const avatarRewards = value.avatarRewards === undefined ? [] : decodeAvatarRewards(value.avatarRewards, rawOwned)
  if (!avatarRewards || !validProfileSelection(value.profileAvatarId, { ownedOutfits, racerCards: cards, avatarRewards })) return undefined
  return { cards, avatarRewards }
}

function decodePassFields({ forgePass, forgePassV2 }: Record<string, unknown>, allowRehearsal: boolean) {
  if (forgePass !== undefined && forgePassV2 !== undefined) return null
  const raw = forgePassV2 === undefined ? forgePass : forgePassV2
  if (raw === undefined) return {}
  const decoded = decodeForgeProgress(raw, allowRehearsal)
  return decoded ? { forgePass: decoded } : null
}

function decodeBackgroundCollection(value: Record<string, unknown>): Pick<CloudProgress, 'backgroundAwards' | 'selectedBackgroundId'> | undefined {
  const awards = value.backgroundAwards === undefined ? undefined : decodeSeasonBackgroundAwards(value.backgroundAwards)
  if (value.backgroundAwards !== undefined && !awards) return undefined
  const selected = value.selectedBackgroundId
  if (selected !== undefined && selected !== null &&
      (typeof selected !== 'string' || !awards?.some(award => award.id === selected))) return undefined
  return { ...(awards ? { backgroundAwards: awards } : {}),
    ...(selected === undefined ? {} : { selectedBackgroundId: selected }) }
}

type ProgressFields = Record<string, unknown> & {
  ledger: Record<string, unknown>
  ownedOutfits: string[]
  revision: number
  legacyImported: boolean
}

function validProgressFields(value: unknown): value is ProgressFields {
  return object(value) && object(value.ledger) && validOwnedOutfits(value.ownedOutfits) &&
    validProgressRevision(value.revision) && typeof value.legacyImported === 'boolean'
}

export function decodeProgress(value: unknown, allowRehearsal = false): CloudProgress | null | undefined {
  if (value === null) return null
  if (!validProgressFields(value)) return undefined
  return decodeProgressFields(value, allowRehearsal)
}

function decodeProgressFields(value: ProgressFields, allowRehearsal: boolean): CloudProgress | undefined {
  const ledger = value.ledger
  if (!validQuestLedger(ledger)) return undefined
  const equipped = object(value.equippedOutfits) ? value.equippedOutfits as OutfitSelection : undefined
  const ownedOutfits = canonicalOwnedOutfits(value.ownedOutfits)
  const collections = decodeProfileCollections(value, ownedOutfits, value.ownedOutfits)
  if (!collections) return undefined
  const { cards, avatarRewards } = collections
  const pass = decodePassFields(value, allowRehearsal)
  if (!pass) return undefined
  const seasonPasses = value.seasonPasses === undefined ? undefined : decodeSeasonPasses(value.seasonPasses)
  if (value.seasonPasses !== undefined && !seasonPasses) return undefined
  const metadata = decodeOptionalProgressMetadata(value)
  const backgrounds = decodeBackgroundCollection(value)
  if (!metadata || !backgrounds) return undefined
  return { ...backgrounds, ledger: ledger as unknown as QuestLedger, ownedOutfits,
    ...(value.profileAvatarId === undefined ? {} : { profileAvatarId: value.profileAvatarId as string | null }),
    ...pass,
    ...(seasonPasses ? { seasonPasses } : {}),
    ...metadata,
    ...(cards.length ? { racerCards: cards } : {}),
    ...(avatarRewards.length ? { avatarRewards: avatarRewards.filter(reward => canonicalOutfit(reward.outfitId) === reward.outfitId) } : {}),
    equippedOutfits: defaultOutfitSelections(equipped, value.ownedOutfits),
    revision: value.revision, legacyImported: value.legacyImported }
}

export function decodePersonalRetirement(value: unknown, owner: string): PersonalSyncRetirement {
  if (!object(value) || typeof value.key !== 'string' || !value.key || value.key.length > 512 ||
      !isDigest(value.sourceHash) || !validRetirement(value.retirement) || value.retirement.owner !== owner ||
      value.retirement.canonicalId === value.key) throw new Error('Invalid private track retirement.')
  if (value.migrated !== undefined && value.migrated !== true) throw new Error('Invalid retirement migration state.')
  const replay = value.replay
  if (replay !== undefined && (value.migrated !== true || !object(replay) || !inboxId(replay.messageId) || !isDigest(replay.hash))) throw new Error('Invalid received replay reference.')
  return { key: value.key, sourceHash: value.sourceHash, retirement: value.retirement,
    ...(value.migrated === true ? { migrated: true as const } : {}),
    ...(object(replay) && inboxId(replay.messageId) && isDigest(replay.hash) ? { replay: { messageId: replay.messageId, hash: replay.hash } } : {}) }
}
