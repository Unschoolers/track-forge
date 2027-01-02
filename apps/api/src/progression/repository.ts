import { eligibleSeason } from '../billing/season.js'
import { observeShopPurchaseTiming } from './shopPurchaseTiming.js'
import { shopOperationRecordId } from './shopReceiptRecord.js'
import type { ShopReceipt } from '../../../../src/domain/progression/shopCommand.js'
import { decodeShopWallet, type ShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { progressionRewardGrants } from './progressionRewardGrants.js'
import type { RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'
import type { VehicleSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import { decodeForgeProgress, isForgeActive, FORGE_PASS } from '../../../../src/domain/progression/forgePass.js'
import { decodeSeasonBackgroundAwards } from '../../../../src/domain/progression/seasonBackground.js'
import { decodeSeasonPasses } from '../../../../src/domain/progression/seasonProgress.js'
import { winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js'
import { seasonAt } from '../admin/seasons/registry.js'
import { guestActivityFence } from '../auth/guestActivityFence.js'
import { decodeSkinOwnership } from '../../../../src/domain/progression/vehicleOwnership.js'
import type { OperationInput } from '@azure/cosmos'
import { isGiftKey } from './giftReceipt.js'
import { assertPlayerOwnerBatchBudget, writePlayerOwnerBatch } from '../infrastructure/playerOwnerBatch.js'
import { HTTP_STATUS, isHttpSuccess } from '../http/httpStatus.js'
import { preserveLegacyReactions } from './driverProgress.js';
import { validWeeklyCupXpReceipts } from '../cups/weeklyCupXp.js';
import { decodeDriverProgress, DRIVER_REWARD_POLICY } from '../../../../src/domain/progression/driverXp.js';
import { decodeAvatarRewards } from '../../../../src/domain/progression/seasonalQuest.js';
import { awardOutfit, decodeRacerCardAwards } from '../../../../src/domain/progression/racerCards.js';
import { auditPaintWallet, summarizePaintEconomy, type PaintWalletAudit, type PaintEconomyTotals } from '../../../../src/domain/progression/paintEconomyAudit.js';
import { paintDelta, decodePaintTransaction, type PaintTransaction, type PaintHistoryPage, type ShopSaleCredit } from '../../../../src/domain/progression/paintTransaction.js';
import { createPaintInventory, decodePaintInventory, paintTotal, getCarPaint, PAINT_IDS, type PaintInventory } from '../../../../src/domain/progression/carPaint.js';
import { validFeaturedProgress } from '../../../../src/domain/progression/featuredQuests.js'
import { claimableRewards, markQuestClaimed, periodIds, rewardCans, QUEST_REWARDS, type QuestPeriod, type QuestReward } from '../../../../src/domain/progression/quests.js';
import { resolveFeaturedPaintCar } from '../cups/featuredPaintResolution.js';
import { addRandomCans } from '../../../../src/domain/progression/carPaint.js';
import { weeklyCup, isWeeklyCupId } from '../../../../src/domain/race/cupLeaderboard.js';
import { isCollectibleOutfit } from '../../../../src/domain/progression/outfits.js';
import { CAR_IDS } from '../../../../src/domain/carId.js';
import { cosmosContainer } from "../infrastructure/cloudCosmos.js";
import type { ApiConfig } from "../infrastructure/config.js";
import { HttpError } from "../http/http.js";
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from "../infrastructure/cosmosErrors.js";
import { advanceForgePass, paintDraw, createProgress, decodeLiveEventProgress, grantVerifiedOutfit, recordVerifiedActivity, type PlayerProgress } from "./progress.js";
import { advanceSeasonal, readSeasonalCatalog } from "./seasonal.js";
import { resolveAccountKind } from '../auth/identityStore.js';
import { requireRegisteredReward } from './rewardEligibility.js';
import { eligibleChallengeAnnouncements } from '../admin/adminInboxStore.js';
import { advanceLiveEventProgress, claimLiveEvent, liveEventStatus } from './liveChallengeProgress.js';
import type { LiveEvent } from '../../../../src/domain/progression/liveChallenge.js';
import { activityReceipt, requireCurrentActivity, type ActivityReceipt, type VerifiedActivity } from "./verifiedActivity.js";
import { emptyRaceMilestones, markRaceMilestone, readRaceMilestones, type RaceMilestones } from '../admin/playerLaunch.js'

function container(config: ApiConfig) { return cosmosContainer(config, "players"); }

/** Read only container metadata. No player item reads, writes, or test records. */
export async function checkPlayersConnectivity(config: ApiConfig): Promise<void> {
  const { resource } = await container(config).read();
  if (resource?.id !== "players" || resource.partitionKey?.paths?.length !== 1 ||
      resource.partitionKey.paths[0] !== "/userId") {
    throw new Error("Unexpected Track Forge players container configuration.");
  }
}

// Older profiles have no trustworthy creation date. Only the winning create records one.
export type StoredProgress = PlayerProgress & { _etag?: string; accountDeletionRequestedAt?: number; readonly firstSyncedAt?: number; readonly raceMilestones?: RaceMilestones };
function validateBackgroundOwnership(resource: StoredProgress): void {
  const backgrounds = resource.backgroundAwards === undefined ? [] : decodeSeasonBackgroundAwards(resource.backgroundAwards)
  if (!backgrounds || (resource.selectedBackgroundId !== undefined && resource.selectedBackgroundId !== null &&
    !backgrounds.some(award => award.id === resource.selectedBackgroundId))) throw new Error('Invalid season background ownership.')
}

function validateStoredCosmetics(resource: StoredProgress): void {
  validateBackgroundOwnership(resource)
  if (resource.profileAvatarId !== undefined && resource.profileAvatarId !== null && typeof resource.profileAvatarId !== 'string') throw new Error('Invalid profile avatar selection.');
  if (!decodeSkinOwnership(resource)) throw new Error('Invalid vehicle skin state.');
  if (resource.racerCards !== undefined) {
    const cards = decodeRacerCardAwards(resource.racerCards);
    if (!cards || cards.some(card => !resource.ownedOutfits.includes(awardOutfit(card)))) throw new Error("Invalid racer card collection.");
  }
  if (resource.giftedAvatarRewards !== undefined && !decodeAvatarRewards(resource.giftedAvatarRewards, resource.ownedOutfits)) throw new Error('Invalid gifted avatar collection.');
}

function validateFeaturedQuests(ledger: PlayerProgress['ledger']): void {
  for (const period of ['daily', 'weekly'] as const) {
    const progress = ledger[period]
    if (!validFeaturedProgress(progress.featured, period, progress.id)) throw new Error('Invalid verified quest progress.')
  }
}

function validateStoredPasses(resource: StoredProgress): void {
  if (resource.forgePass !== undefined && !decodeForgeProgress(resource.forgePass)) throw new Error('Invalid Forge Pass progress.')
  if (resource.seasonPasses !== undefined && !decodeSeasonPasses(resource.seasonPasses)) throw new Error('Invalid season progress.')
  const cups = [...(resource.forgePass?.cups ?? []), ...(resource.seasonPasses ?? []).flatMap(pass => pass.progress.cups ?? [])]
  if (new Set(cups).size !== cups.length) throw new Error('Duplicate season Cup credit.')
}

function validateStoredCollections(resource: StoredProgress): void {
  validateStoredPasses(resource)
  if (resource.paintSequence !== undefined && (!Number.isSafeInteger(resource.paintSequence) || resource.paintSequence < 1)) throw new Error("Invalid paint ledger sequence.");
  validateStoredCosmetics(resource);
  validateFeaturedQuests(resource.ledger)
  if (resource.liveEventProgress !== undefined && !decodeLiveEventProgress(resource.liveEventProgress)) throw new Error('Invalid live event progress.');
  if (resource.driverProgress !== undefined && !decodeDriverProgress(resource.driverProgress)) throw new Error('Invalid driver progression.');
  if (resource.weeklyCupXp !== undefined && !validWeeklyCupXpReceipts(resource.weeklyCupXp)) throw new Error('Invalid Cup XP receipts.');
}

export async function readProgress(config: ApiConfig, userId: string): Promise<StoredProgress | null> {
  try {
    const { resource } = await withCosmosRetry(() => container(config).item("progress", userId).read<StoredProgress>());
    if (!resource) return null;
    if (resource.schemaVersion !== 1 || resource.userId !== userId || resource.id !== "progress" || !resource._etag || !Number.isSafeInteger(resource.revision) || resource.revision < 1) {
      throw new Error("Invalid Track Forge progress document.");
    }
    validateStoredCollections(resource);
    const shop = decodeShopWallet(resource.shop);
    if (!shop) throw new Error('Invalid shop wallet.');
    const driverProgress = resource.driverProgress === undefined ? undefined : preserveLegacyReactions(resource.driverProgress);
    return { ...resource, shop, ...(driverProgress === undefined ? {} : { driverProgress }) };
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

/** A single conditional create is the per-account migration marker. A second
 * device or a retried request always receives the first committed inventory. */
export async function initializeProgress(config: ApiConfig, userId: string, now: number, legacy?: unknown): Promise<PlayerProgress> {
  const existing = await readProgress(config, userId);
  if (existing) return existing;
  const proposed = { ...createProgress(userId, now, legacy), shopTiming: {}, firstSyncedAt: now, raceMilestones: emptyRaceMilestones() };
  const fence = await guestActivityFence(config, userId);
  if (fence.length) return initializeGuestProgress(config, proposed, fence);
  try {
    const result = await withCosmosRetry(() => container(config).items.create(proposed));
    if (!result.resource) throw new Error("Progress initialization returned no resource.");
    return proposed;
  } catch (error) {
    if (!isConflictError(error)) throw error;
    const winner = await readProgress(config, userId);
    if (!winner) throw error;
    return winner;
  }
}

/** Guest initialization and its lifecycle guard share the owner partition. */
async function initializeGuestProgress(config: ApiConfig, proposed: PlayerProgress, firstFence: OperationInput[]): Promise<PlayerProgress> {
  let fence = firstFence
  for (let attempt = 0; attempt < 5; attempt++) {
    const create: OperationInput = { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(proposed)) }
    if (await writePlayerOwnerBatch(config, proposed.userId, [create, ...fence])) return proposed
    const existing = await readProgress(config, proposed.userId)
    if (existing) return existing
    fence = await guestActivityFence(config, proposed.userId)
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Inventory initialization changed; retry.')
}

type StoredPaintTransaction = PaintTransaction & { userId: string };
export type EconomyCommand = { type: 'quest-reward'; sourceId: string; earnedAt?: number } | { type: 'live-event-reward'; sourceId: string } | { type: 'paint-purchase'; sourceId: string } | { type: 'inbox-gift'; sourceId: string } | { type: 'paint-conversion'; sourceId: string } | { type: 'driver-level-reward'; sourceId: string; level: number };

type LedgerEntryCommand = EconomyCommand | { type: 'opening-balance'; sourceId: 'opening' } |
  { type: 'shop-sale'; sourceId: string; shopSale: ShopSaleCredit };

function entry(current: PlayerProgress, next: PlayerProgress, now: number, command: LedgerEntryCommand): StoredPaintTransaction {
  const { type, sourceId } = command;
  const earnedAt = type === 'quest-reward' ? command.earnedAt : undefined;
  const sequence = (current.paintSequence ?? 0) + 1;
  return { id: `paint:${sourceId}`, userId: current.userId, kind: 'paint-transaction', schemaVersion: 1,
    economyVersion: 1, sequence, timestamp: now, type, sourceId,
    ...(earnedAt === undefined ? {} : { earnedAt }),
    ...(type === 'shop-sale' ? { shopSale: command.shopSale } : {}),
    ...(type === 'driver-level-reward' ? { driverLevels: {
      from: command.level - 1,
      to: command.level,
      policy: DRIVER_REWARD_POLICY,
    } } : {}),
    delta: paintDelta(type === 'opening-balance' ? createPaintInventory() : current.ledger.inventory, next.ledger.inventory),
    ...(type === 'opening-balance' && current.legacyImported ? { legacyImported: true } : {}) };
}

export async function listPaintTransactions(config: ApiConfig, userId: string, now: number, before?: number, historyVersion: 1 | 2 = 1): Promise<PaintHistoryPage> {
  const progress = await ensurePaintLedger(config, userId, now);
  if (!progress) return { items: [] };
  return readPaintHistoryPage(config, userId, before ?? (progress.paintSequence ?? 0) + 1, 25, historyVersion);
}

export async function readPaintHistoryPage(config: ApiConfig, userId: string, upper: number, limit = 25, historyVersion: 1 | 2 = 2): Promise<PaintHistoryPage> {
  if (!Number.isSafeInteger(limit) || limit < 1 || limit > 25) throw new Error('Invalid paint history page size.');
  const legacy = historyVersion === 1;
  const versionFilter = legacy ? ' AND (NOT IS_DEFINED(c.type) OR c.type != @excludedType)' : '';
  const result = await withCosmosRetry(() => container(config).items.query<StoredPaintTransaction>({
    query: `SELECT TOP ${limit + 1} * FROM c WHERE c.kind = @kind AND c.userId = @user AND c.sequence < @before${versionFilter} ORDER BY c.sequence DESC`,
    parameters: [{ name: '@kind', value: 'paint-transaction' }, { name: '@user', value: userId }, { name: '@before', value: upper },
      ...(legacy ? [{ name: '@excludedType', value: 'shop-sale' }] : [])],
  }, { partitionKey: userId, maxItemCount: limit + 1 }).fetchAll());
  const items = result.resources.map(raw => {
    const tx = decodePaintTransaction(raw);
    if (!tx || raw.userId !== userId || tx.sequence >= upper || (legacy && tx.type === 'shop-sale')) throw new Error('Invalid paint ledger history.');
    return tx;
  });
  if (items.length > limit + 1 || items.some((tx, index) => index > 0 && tx.sequence >= (items[index - 1]?.sequence ?? 0))) {
    throw new Error('Invalid paint ledger order.');
  }
  const page = items.slice(0, limit);
  const last = page.at(-1);
  return { items: page, ...(items.length > limit && last ? { nextBefore: last.sequence } : {}) };
}

/** Read-only audit against one captured snapshot. Never migrate or modify a wallet here. */
export async function inspectPaintWallet(config: ApiConfig, userId: string): Promise<PaintWalletAudit | null> {
  const progress = await readProgress(config, userId);
  if (!progress?.paintSequence) return null;
  const inventory = decodePaintInventory(progress.ledger.inventory);
  if (!inventory || progress.ledger.balance !== paintTotal(inventory)) throw new Error('Invalid materialized paint balance.');
  const items: PaintTransaction[] = [];
  let before: number | undefined = progress.paintSequence + 1;
  // A bounded operational audit. Large accounts are explicitly incomplete, never marked reconciled.
  while (before !== undefined && items.length < 1000) {
    const page = await readPaintHistoryPage(config, userId, before);
    items.push(...page.items);
    before = page.nextBefore;
  }
  return auditPaintWallet(inventory, progress.paintSequence, items);
}

/** One explicitly requested, bounded cross-partition analytics page. No identities or raw records returned. */
export async function paintEconomyPage(config: ApiConfig, from: number, to: number, cursor?: string): Promise<{ totals: PaintEconomyTotals; cursor?: string; requestCharge: number }> {
  const page = await withCosmosRetry(() => container(config).items.query<StoredPaintTransaction>({
    query: 'SELECT * FROM c WHERE c.kind = @kind AND c.timestamp >= @from AND c.timestamp < @to',
    parameters: [{ name: '@kind', value: 'paint-transaction' }, { name: '@from', value: from }, { name: '@to', value: to }],
  }, { maxItemCount: 100, ...(cursor ? { continuationToken: cursor } : {}) }).fetchNext());
  const transactions = page.resources.map(raw => {
    const tx = decodePaintTransaction(raw);
    if (!tx || tx.timestamp < from || tx.timestamp >= to) throw new Error('Invalid analytics transaction.');
    return tx;
  });
  if (transactions.length > 100) throw new Error('Unexpected analytics page size.');
  return { totals: summarizePaintEconomy(transactions), requestCharge: page.requestCharge,
    ...(page.continuationToken ? { cursor: page.continuationToken } : {}) };
}

export async function readPaintTransaction(config: ApiConfig, userId: string, id: string): Promise<PaintTransaction | null> {
  try {
    const { resource } = await container(config).item(id, userId).read<StoredPaintTransaction>();
    if (!resource) return null;
    const decoded = decodePaintTransaction(resource);
    if (!decoded || resource.userId !== userId || decoded.id !== id) throw new Error('Invalid paint transaction.');
    return decoded;
  } catch (error) { if (isNotFoundError(error)) return null; throw error; }
}

/** Prepare only the wallet projection and its matching immutable receipt. The caller
 * must include both operations in the same fenced owner batch as the gift claim. */
export function paintGiftOperations(current: StoredProgress, inventory: PaintInventory, key: string, now: number): OperationInput[] {
  if (!isGiftKey(key) || !current._etag || !current.paintSequence ||
      current.accountDeletionRequestedAt !== undefined) throw new Error('Invalid paint gift progress fence.')
  const next = { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } }
  const transaction = entry(current, next, now, { type: 'inbox-gift', sourceId: `admin-gift:${key}` })
  if (!decodePaintTransaction(transaction)) throw new Error('Invalid paint gift transaction.')
  const document = { ...nextDocument(current, next), paintSequence: transaction.sequence }
  return [
    { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(transaction)) },
    { operationType: 'Replace', id: current.id, ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) },
  ]
}

/** Shared atomic receipt + ETag-protected projection commit. Unknown outcomes must be retried by stable ID. */
async function commitReceipt(config: ApiConfig, current: StoredProgress, receipt: { id: string; userId: string }, document: PlayerProgress, activityAt?: number): Promise<boolean> {
  return commitReceipts(config, current, [receipt], document, activityAt === undefined ? undefined : { activityAt })
}

async function commitReceipts(config: ApiConfig, current: StoredProgress, receipts: readonly { id: string; userId: string }[], document: PlayerProgress, options?: { activityAt?: number; guard?: OperationInput }): Promise<boolean> {
  const fence = await guestActivityFence(config, current.userId, options?.activityAt);
  if (options?.guard) fence.push(options.guard);
  const operations: OperationInput[] = [
    ...receipts.map(receipt => ({ operationType: 'Create' as const, resourceBody: { ...receipt } })),
    { operationType: 'Replace', id: 'progress', ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) },
    ...fence,
  ]
  assertPlayerOwnerBatchBudget(operations)
  try {
    const result = await container(config).items.batch(operations, current.userId);
    return receiptBatchResult(operations.length, result.result?.map(operation => operation.statusCode) ?? []);
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if ([error, cause].some(value => isConflictError(value) || isPreconditionFailedError(value))) return false;
    throw error;
  }
}

function receiptBatchResult(expected: number, statuses: readonly number[]): boolean {
  if (statuses.length === expected && statuses.every(isHttpSuccess)) return true;
  if (statuses.some(code => code === HTTP_STATUS.conflict || code === HTTP_STATUS.preconditionFailed || code === HTTP_STATUS.notFound)) return false;
  throw new Error(`Receipt transaction failed: ${statuses.join(',')}`);
}

function preparePaintOpening(current: StoredProgress, now: number): StoredPaintTransaction | undefined {
  if (current.paintSequence !== undefined) return;
  const inventory = decodePaintInventory(current.ledger.inventory);
  if (!inventory || current.ledger.balance !== paintTotal(inventory)) throw new Error('Invalid opening paint inventory.');
  return entry(current, current, now, { type: 'opening-balance', sourceId: 'opening' });
}

export async function commitBillingProgress<T extends { id: string; userId: string; grantedAt: number }>(config: ApiConfig, current: StoredProgress, next: PlayerProgress,
  receipt: T, guard?: OperationInput): Promise<boolean> {
  if (!current._etag || current.accountDeletionRequestedAt !== undefined || current.userId !== receipt.userId ||
      current.userId !== next.userId) throw new Error('Invalid billing progress fence.')
  const grants = progressionRewardGrants(current, next, receipt.grantedAt)
  return commitReceipts(config, current, [receipt, ...grants], nextDocument(current, next), guard ? { guard } : undefined)
}

function shopPaintEntries(current: StoredProgress, document: StoredProgress, receipt: ShopReceipt): StoredPaintTransaction[] {
  if (!receipt.credited) return [];
  if (receipt.command.kind === 'equip') throw new Error('Equipment cannot sell paint.');
  const opening = preparePaintOpening(current, receipt.timestamp);
  const before = opening ? { ...current, paintSequence: opening.sequence } : current;
  const transaction = entry(before, document, receipt.timestamp, { type: 'shop-sale', sourceId: shopOperationRecordId(receipt.operationId),
    shopSale: { rate: receipt.command.rate, credited: receipt.credited } });
  if (!decodePaintTransaction(transaction)) throw new Error('Invalid shop paint transaction.');
  document.paintSequence = transaction.sequence;
  return opening ? [opening, transaction] : [transaction];
}

/** Commit the wallet projection and every receipt using the same observed player ETag. */
export async function commitShopProgress(config: ApiConfig, current: StoredProgress,
  change: { ledger: PlayerProgress['ledger']; wallet: ShopWallet; receipt: ShopReceipt }): Promise<boolean> {
  if (!current._etag || current.accountDeletionRequestedAt !== undefined) throw new Error('Invalid shop progress fence.');
  const { ledger, wallet, receipt } = change;
  const document = nextDocument(current, { ...current, ledger, shop: wallet });
  const timing = observeShopPurchaseTiming(current.shopTiming, current.shop, receipt);
  if (timing) document.shopTiming = timing;
  const operation = { userId: current.userId, id: shopOperationRecordId(receipt.operationId), kind: 'shop-operation', schemaVersion: 1, receipt };
  return commitReceipts(config, current, [operation, ...shopPaintEntries(current, document, receipt)], document, { activityAt: receipt.timestamp });
}

/** Lazy, idempotent opening balance; preserves existing revision and ownership. */
export async function ensurePaintLedger(config: ApiConfig, userId: string, now: number): Promise<StoredProgress | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readProgress(config, userId);
    if (current?.accountDeletionRequestedAt !== undefined) throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.');
    if (!current) return null;
    const opening = preparePaintOpening(current, now);
    if (!opening) return current;
    const document = { ...nextDocument(current, current), revision: current.revision, paintSequence: 1 };
    if (await commitReceipt(config, current, opening, document)) {
      const stored = await readProgress(config, userId);
      if (!stored?.paintSequence) throw new Error('Opening balance not available after commit.');
      return stored;
    }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Ledger initialization changed; retry.');
}

interface RewardDeliveryContext { readonly now: number; readonly cupSkinId?: VehicleSkinId | undefined; readonly verifiedQuestProgress?: true }
type RewardChangeContext = number | RewardDeliveryContext
type PersistProgressContext = RewardDeliveryContext & { readonly economy: EconomyCommand | undefined }

function deliveryContext(context: RewardChangeContext): RewardDeliveryContext {
  return typeof context === 'number' ? { now: context } : context
}

export async function changeProgress(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress, economy?: EconomyCommand, context: RewardChangeContext = Date.now()): Promise<PlayerProgress> {
  return (await changeProgressWithReceipt(config, userId, change, economy, context)).progress;
}


function sameFencedLedger(current: PlayerProgress, next: PlayerProgress, context: RewardDeliveryContext): boolean {
  if (next.ledger === current.ledger) return true
  const before = current.ledger
  const after = next.ledger
  return context.verifiedQuestProgress === true && before.inventory === after.inventory && before.balance === after.balance &&
    before.paintGarage === after.paintGarage && before.version === after.version
}

/** Server-owned non-paint reward projection. An explicitly verified quest update
 * may advance counts only; it cannot grant or spend paint. Preserve old period
 * rewards before committing any rollover. The owner fence and progress commit together. */
export async function changeFencedProgress(config: ApiConfig, userId: string,
  change: (current: PlayerProgress) => PlayerProgress, fence: () => Promise<OperationInput>, context: RewardDeliveryContext = { now: Date.now() }): Promise<PlayerProgress> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readProgress(config, userId)
    if (!current?._etag) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
    if (current.accountDeletionRequestedAt !== undefined)
      throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.')
    // Read progress before the authority. Deletion changes its ETag atomically,
    // and a read which already contains the deletion marker cannot grant.
    const guard = await fence()
    const next = change(current)
    if (next.id !== current.id || next.userId !== userId || !sameFencedLedger(current, next, context))
      throw new Error('Fenced progression must not change paint or account identity.')
    if (next === current) return current
    if (next.ledger !== current.ledger) await preserveExpiredQuestRewards(config, current, context.now)
    const document = nextDocument(current, next)
    const guestFence = await guestActivityFence(config, userId)
    const grants = progressionRewardGrants(current, next, context.now, context.cupSkinId)
    const grantOperations = grants.map(grant => ({ operationType: 'Create' as const, resourceBody: JSON.parse(JSON.stringify(grant)) }))
    if (await writePlayerOwnerBatch(config, userId, [guard, ...guestFence, ...grantOperations, { operationType: 'Replace', id: current.id,
      ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) }])) return document
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Fenced progression changed; retry.')
}

function classifyInventoryChange(current: PlayerProgress, next: PlayerProgress, delta: PaintTransaction['delta'], economy?: EconomyCommand): EconomyCommand {
  const amounts = PAINT_IDS.map(color => delta[color] ?? 0);
  let command = economy;
  if (!command) {
    const unlocks = CAR_IDS.flatMap(car => getCarPaint(next.ledger.paintGarage, car).owned
      .filter(color => !getCarPaint(current.ledger.paintGarage, car).owned.includes(color))
      .map(color => `${car}:${color}`));
    if (unlocks.length === 1 && amounts.every(amount => amount <= 0)) command = { type: 'paint-purchase', sourceId: `unlock:${unlocks[0]}` };
  }
  if (!command || (command.type !== 'paint-conversion' && amounts.some(amount => command?.type === 'paint-purchase' ? amount > 0 : amount < 0)))
    throw new Error('Unclassified inventory change.');
  return command;
}

/** Shared paint ledger derivation; an isolated rehearsal embeds the receipt in its
 * own run document rather than creating a live paint-transaction item. */
export function prepareScopedPaintChange(current: PlayerProgress, next: PlayerProgress, now: number, economy?: EconomyCommand): {
  progress: PlayerProgress; transaction?: PaintTransaction
} {
  const delta = paintDelta(current.ledger.inventory, next.ledger.inventory)
  if (!Object.keys(delta).length) return { progress: next }
  const command = classifyInventoryChange(current, next, delta, economy)
  const transaction = decodePaintTransaction(entry(current, next, now, command))
  if (!transaction) throw new Error('Invalid proposed scoped paint transaction.')
  return { progress: { ...next, paintSequence: transaction.sequence }, transaction }
}

// A competing identical exchange can commit after the receipt lookup but before
// the progress read. Recover only its exact receipt; unrelated stale commands
// and insufficient balances must still fail.
async function recoverConversionConflict(config: ApiConfig, userId: string, economy: EconomyCommand | undefined,
  error: unknown): Promise<{ progress: PlayerProgress; transaction: PaintTransaction }> {
  if (economy?.type !== 'paint-conversion' || !(error instanceof HttpError) || error.status !== 409) throw error;
  const transaction = await readPaintTransaction(config, userId, `paint:${economy.sourceId}`);
  if (!transaction) throw error;
  const progress = await readProgress(config, userId);
  if (!progress) throw error;
  return { progress, transaction };
}

async function tryProgressChange(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress, context: PersistProgressContext) {
  const { economy, now } = context
  const duplicate = economy && economy.type !== 'paint-purchase' ? await readPaintTransaction(config, userId, `paint:${economy.sourceId}`) : null;
  const current = await ensurePaintLedger(config, userId, now);
  if (!current) throw new HttpError(HTTP_STATUS.conflict, "Initialize your inventory first.");
  if (duplicate) return { progress: current, transaction: duplicate };
  await preserveExpiredQuestRewards(config, current, now);
  let next: PlayerProgress;
  try { next = change(current); }
  catch (error) { return recoverConversionConflict(config, userId, economy, error); }
  if (next.userId !== userId || next.id !== "progress") throw new Error("Progress partition identity cannot change.");
  if (next === current) return { progress: current };
  return persistProgressChange(config, current, next, context)
}

async function persistProgressChange(config: ApiConfig, current: StoredProgress, next: PlayerProgress, { economy, now, cupSkinId }: PersistProgressContext) {
  const { userId } = current
  const document = nextDocument(current, next);
  const delta = paintDelta(current.ledger.inventory, document.ledger.inventory);
  const grants = progressionRewardGrants(current, next, now, cupSkinId)
  if (Object.keys(delta).length) {
    return commitInventoryChange(config, current, document, delta, { economy, now, grants });
  }
  if (grants.length) return await commitReceipts(config, current, grants, document) ? { progress: document } : undefined
  const guestFence = await guestActivityFence(config, userId);
  if (guestFence.length) {
    const operations: OperationInput[] = [...guestFence, { operationType: 'Replace', id: current.id,
      ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) }];
    if (await writePlayerOwnerBatch(config, userId, operations)) return { progress: document };
    return;
  }
  try {
    await container(config).item("progress", userId).replace(document, {
      accessCondition: { type: "IfMatch", condition: current._etag ?? "" }
    });
    return { progress: document };
  } catch (error) {
    if (!isPreconditionFailedError(error)) throw error;
  }
}

export async function changeProgressWithReceipt(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress, economy?: EconomyCommand, context: RewardChangeContext = Date.now()): Promise<{ progress: PlayerProgress; transaction?: PaintTransaction }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const committed = await tryProgressChange(config, userId, change, { economy, ...deliveryContext(context) });
    if (committed) return committed;
  }
  throw new HttpError(HTTP_STATUS.conflict, "Inventory changed; retry.");
}

type LiveReceiptChange = (current: PlayerProgress, index: number) => PlayerProgress

function prepareLiveReceipts(current: StoredProgress, sources: readonly string[], change: LiveReceiptChange, now: number) {
  const transactions: PaintTransaction[] = []
  const stored: StoredPaintTransaction[] = []
  let next: PlayerProgress = current
  for (const source of sources) {
    const changed = change(next, transactions.length)
    if (changed.userId !== current.userId || changed.id !== 'progress') throw new Error('Progress partition identity cannot change.')
    const delta = paintDelta(next.ledger.inventory, changed.ledger.inventory)
    const command = classifyInventoryChange(next, changed, delta, { type: 'live-event-reward', sourceId: source })
    const transaction = entry(next, changed, now, command)
    const decoded = decodePaintTransaction(transaction)
    if (!decoded || Object.values(decoded.delta).reduce((sum, count) => sum + count, 0) !== 1)
      throw new Error('Invalid individual reward transaction.')
    stored.push(transaction)
    transactions.push(decoded)
    next = { ...changed, paintSequence: transaction.sequence }
  }
  const document = { ...nextDocument(current, next), paintSequence: next.paintSequence }
  return { document, stored, transactions }
}

/** Commit a fixed set of live rewards and their individual receipts together.
 * A mixed replay is rejected so callers cannot silently spend a different set of slots. */
export async function changeProgressWithLiveReceipts(config: ApiConfig, userId: string, sources: readonly string[],
  change: LiveReceiptChange, now: number): Promise<{ progress: PlayerProgress; transactions: readonly PaintTransaction[] }> {
  if (!sources.length || new Set(sources).size !== sources.length) throw new Error('Invalid reward sources.')
  for (let attempt = 0; attempt < 5; attempt++) {
    const existing = await Promise.all(sources.map(source => readPaintTransaction(config, userId, `paint:${source}`)))
    const current = await ensurePaintLedger(config, userId, now)
    if (!current) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.')
    const found = existing.filter((receipt): receipt is PaintTransaction => receipt !== null)
    if (found.length === sources.length) return { progress: current, transactions: found }
    if (found.length) throw new HttpError(HTTP_STATUS.conflict, 'Some spins were already used. Reopen the pass to refresh.')
    await preserveExpiredQuestRewards(config, current, now)
    const { document, stored, transactions } = prepareLiveReceipts(current, sources, change, now)
    if (await commitReceipts(config, current, stored, document)) return { progress: document, transactions }
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Inventory changed; retry.')
}

async function commitInventoryChange(config: ApiConfig, current: StoredProgress, document: PlayerProgress, delta: PaintTransaction['delta'],
  { economy, now, grants }: { economy: EconomyCommand | undefined; now: number; grants: readonly RewardGrant[] }): Promise<{ progress: PlayerProgress; transaction: PaintTransaction } | undefined> {
  // Only explicit reward/exchange receipts and permanent paint unlocks may change balances.
  const command = classifyInventoryChange(current, document, delta, economy);
  const transaction = entry(current, document, now, command);
  document.paintSequence = transaction.sequence;
  const publicTransaction = decodePaintTransaction(transaction);
  if (!publicTransaction) throw new Error('Invalid proposed paint transaction.');
  if (await commitReceipts(config, current, [transaction, ...grants], document)) return { progress: document, transaction: publicTransaction };
  return undefined;
}

function nextDocument(current: StoredProgress, next: PlayerProgress): StoredProgress {
  const communityPolicyAcceptance = next.communityPolicyAcceptance ?? current.communityPolicyAcceptance;
  const soloDrift = next.soloDrift ?? current.soloDrift;
  return { id: next.id, userId: next.userId, schemaVersion: next.schemaVersion,
    ledger: next.ledger, shop: next.shop ?? current.shop, ownedOutfits: next.ownedOutfits, equippedOutfits: next.equippedOutfits,
    ...(next.profileAvatarId === undefined ? {} : { profileAvatarId: next.profileAvatarId }),
    ...storedProgressMetadata(current),
    legacyImported: next.legacyImported, revision: current.revision + 1,
    activityWeek: next.activityWeek, activityIds: next.activityIds, seasonalProgress: next.seasonalProgress,
    ...(communityPolicyAcceptance === undefined ? {} : { communityPolicyAcceptance }),
    ...(next.driverProgress === undefined ? {} : { driverProgress: next.driverProgress }),
    ...(soloDrift === undefined ? {} : { soloDrift }),
    ...(next.weeklyCupXp === undefined ? {} : { weeklyCupXp: next.weeklyCupXp }),
    ...storedCareerRewards(next), ...storedTuningUsage(current, next) };
}

function storedTuningUsage(current: StoredProgress, next: PlayerProgress) {
  const tuningUsage = next.tuningUsage ?? current.tuningUsage;
  return tuningUsage === undefined ? {} : { tuningUsage };
}

function storedCareerRewards(next: PlayerProgress) {
  return {
    ...(next.racerCards === undefined ? {} : { racerCards: next.racerCards }),
    ...(next.giftedAvatarRewards === undefined ? {} : { giftedAvatarRewards: next.giftedAvatarRewards }),
    ...(next.forgePass ? { forgePass: next.forgePass } : {}),
    ...(next.seasonPasses ? { seasonPasses: next.seasonPasses } : {}),
    ...(next.backgroundAwards ? { backgroundAwards: next.backgroundAwards } : {}),
    ...(next.selectedBackgroundId === undefined ? {} : { selectedBackgroundId: next.selectedBackgroundId }),
    ...(next.liveEventProgress === undefined ? {} : { liveEventProgress: next.liveEventProgress }),
    ...(next.studioSkins ? { studioSkins: next.studioSkins } : {}),
    ...(next.vintageSkin === undefined ? {} : { vintageSkin: next.vintageSkin }),
    ...(next.monsterTruckSkin === undefined ? {} : { monsterTruckSkin: next.monsterTruckSkin }),
    ...(next.sleighSkin === undefined ? {} : { sleighSkin: next.sleighSkin }) };
}

// Preserve server-owned metadata independently of the proposed gameplay changes.
function storedProgressMetadata(current: StoredProgress) {
  return {
    ...(current.shopTiming === undefined ? {} : { shopTiming: current.shopTiming }),
    ...(current.firstSyncedAt === undefined ? {} : { firstSyncedAt: current.firstSyncedAt }),
    ...(current.raceMilestones === undefined ? {} : { raceMilestones: current.raceMilestones }),
    ...(current.paintSequence === undefined ? {} : { paintSequence: current.paintSequence }),
    ...(current.accountDeletionRequestedAt === undefined ? {} : { accountDeletionRequestedAt: current.accountDeletionRequestedAt }) };
}

async function readReceipt(config: ApiConfig, receipt: ActivityReceipt): Promise<ActivityReceipt | null> {
  try {
    const { resource } = await container(config).item(receipt.id, receipt.userId).read<ActivityReceipt>();
    if (!resource) return null;
    if (resource.kind !== receipt.kind || resource.id !== receipt.id || resource.userId !== receipt.userId ||
        resource.fingerprint !== receipt.fingerprint) throw new HttpError(HTTP_STATUS.conflict, "Verified activity ID was reused with different facts.");
    return resource;
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

export async function currentQuestSeason(config: ApiConfig, now: number) {
  return isForgeActive(now) ? winterSeason : now >= FORGE_PASS.endsAt ? seasonAt(config, now) : undefined
}

async function progressFromActivity(config: ApiConfig, current: StoredProgress, activity: VerifiedActivity, now: number,
  { catalog, season }: { catalog: ReturnType<typeof readSeasonalCatalog>; season: SeasonDefinition | undefined }): Promise<PlayerProgress> {
  const { userId } = current
  const quest = recordVerifiedActivity(current, now, activity.id, activity.event)
  const registered = (catalog.length > 0 || season !== undefined) && await resolveAccountKind(config, userId) === 'registered'
  const eligible = registered ? await eligibleSeason(config, userId, season) : undefined
  const earned = eligible ? advanceForgePass(quest, now, eligible) : quest
  const seasonal = registered ? advanceSeasonal(earned, catalog, activity.occurredAt, activity.event) : quest
  const liveEvents = activity.event.kind === 'race' ? await eligibleChallengeAnnouncements(config, userId, now) : []
  return advanceLiveEventProgress(seasonal, liveEvents, activity, now)
}

function activityDocument(current: StoredProgress, next: PlayerProgress, receipt: ActivityReceipt, now: number) {
  const document = nextDocument(current, next)
  const milestones = readRaceMilestones(current.raceMilestones)
  if (receipt.summary?.kind !== 'finish' || current.firstSyncedAt === undefined || !milestones) return document
  return { ...document, raceMilestones: markRaceMilestone(milestones, current.firstSyncedAt, now) }
}

/** Internal only. Receipt creation and conditional progress replacement commit
 * in one logical-partition transaction. A retry after an ambiguous commit is safe. */
export async function commitVerifiedActivity(config: ApiConfig, userId: string, now: number, activity: VerifiedActivity, casual = false): Promise<PlayerProgress> {
  if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(HTTP_STATUS.notFound, 'Not found.');
  const receipt = activityReceipt(userId, activity, now, casual);
  const catalog = readSeasonalCatalog();
  const season = await currentQuestSeason(config, now)
  for (let attempt = 0; attempt < 5; attempt++) {
    // Read receipt before progress so an acknowledged receipt cannot return a snapshot
    // from before its transaction on the same session.
    const duplicate = await readReceipt(config, receipt);
    const current = await readProgress(config, userId);
    if (!current) throw new HttpError(HTTP_STATUS.conflict, "Initialize your inventory first.");
    if (current.accountDeletionRequestedAt !== undefined)
      throw new HttpError(HTTP_STATUS.gone, 'This account is being deleted.');
    if (duplicate) return current;
    requireCurrentActivity(activity, now);
    await preserveExpiredQuestRewards(config, current, now);
    const next = await progressFromActivity(config, current, activity, now, { catalog, season })
    const document = activityDocument(current, next, receipt, now)
    const grants = progressionRewardGrants(current, next, now)
    if (await commitReceipts(config, current, [receipt, ...grants], document, casual ? { activityAt: now } : undefined)) return document;
  }
  throw new HttpError(HTTP_STATUS.conflict, "Activity transaction changed; retry the same activity ID.");
}

/** Atomic exact paint claim. The account activity receipt and event progress share its partition. */
export async function claimLiveEventReward(config: ApiConfig, userId: string, event: LiveEvent, now: number) {
  const sourceId = `event:${event.id}`
  const result = await changeProgressWithReceipt(config, userId, current => claimLiveEvent(current, event),
    { type: 'live-event-reward', sourceId }, now)
  const transaction = result.transaction ?? await readPaintTransaction(config, userId, `paint:${sourceId}`)
  if (transaction?.type !== 'live-event-reward' || transaction.sourceId !== sourceId ||
      transaction.delta[event.challenge.rewardColor] !== event.challenge.rewardCount ||
      Object.keys(transaction.delta).length !== 1) throw new Error('Live event reward receipt unavailable or mismatched.')
  const status = liveEventStatus(result.progress, [event])[0]
  if (!status?.claimed) throw new Error('Live event claim was not committed.')
  return { progress: result.progress, event: status, transaction }
}

/** Future verified event/purchase integration; never directly callable by HTTP clients. */
export async function commitVerifiedOutfit(config: ApiConfig, userId: string, outfitId: string) {
  await requireRegisteredReward(config, userId);
  return changeProgress(config, userId, current => grantVerifiedOutfit(current, outfitId));
}


// Durable entitlement is independent of its delivery receipt. Both are retained
// permanently in the same /userId partition. Only internal server rules create them.
type RewardSpec =
  | { readonly source: 'weekly-cup'; readonly week: number; readonly outfitId: string; readonly completedAt?: number }
  | { readonly source: 'quest'; readonly period: QuestPeriod; readonly periodId: number; readonly reward: QuestReward; readonly earnedAt: number };
interface RewardEntitlement {
  id: string; userId: string; kind: 'reward-entitlement'; schemaVersion: 1;
  spec: RewardSpec; recordedAt: number; status: 'pending' | 'granted'; grantedAt?: number;
  attempts?: number; lastAttemptAt?: number; lastFailure?: 'conflict' | 'unavailable'; ttl: -1; _etag?: string;
}
interface OutfitReceipt {
  id: string; userId: string; kind: 'reward-grant'; entitlementId: string; outfitId: string; grantedAt: number; ttl: -1;
}
function rewardId(spec: RewardSpec): string {
  return spec.source === 'weekly-cup' ? `reward:cup:${spec.week}` : `reward:quest:${spec.period}:${spec.periodId}:${spec.reward}`;
}
function nonnegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function validOptionalCount(value: unknown): boolean {
  return value === undefined || nonnegativeInteger(value);
}

function validateReward(row: RewardEntitlement, userId: string, id: string): RewardEntitlement {
  if (row.kind !== 'reward-entitlement' || row.schemaVersion !== 1 || row.userId !== userId || row.id !== id ||
      !row._etag || !nonnegativeInteger(row.recordedAt) ||
      (row.status !== 'pending' && row.status !== 'granted') ||
      !validOptionalCount(row.attempts) || !validOptionalCount(row.lastAttemptAt) ||
      (row.lastFailure !== undefined && row.lastFailure !== 'conflict' && row.lastFailure !== 'unavailable') ||
      (row.status === 'granted' && (row.grantedAt === undefined || !Number.isSafeInteger(row.grantedAt) || row.grantedAt < row.recordedAt)) ||
      !validRewardSpec(row.spec, id)) throw new Error('Invalid reward entitlement.');
  return row;
}

function requireRewardEtag(etag: string | undefined): string {
  if (!etag) throw new Error('Invalid reward entitlement.');
  return etag;
}

function validRewardSpec(spec: RewardSpec | undefined, id: string): boolean {
  if (!spec) return false
  if (spec.source === 'weekly-cup') return isWeeklyCupId(spec.week) && weeklyCup(spec.week).reward === spec.outfitId && rewardId(spec) === id
  if (spec.source !== 'quest' || (spec.period !== 'daily' && spec.period !== 'weekly') ||
      !Number.isSafeInteger(spec.periodId) || !Number.isSafeInteger(spec.earnedAt) ||
      periodIds(spec.earnedAt)[spec.period] !== spec.periodId || !QUEST_REWARDS.includes(spec.reward)) return false
  return rewardId(spec) === id
}
async function readReward(config: ApiConfig, userId: string, id: string): Promise<RewardEntitlement | null> {
  try {
    const { resource } = await withCosmosRetry(() => container(config).item(id, userId).read<RewardEntitlement>());
    return resource ? validateReward(resource, userId, id) : null;
  } catch (error) { if (isNotFoundError(error)) return null; throw error; }
}
async function ensureReward(config: ApiConfig, userId: string, spec: RewardSpec, now: number): Promise<RewardEntitlement> {
  const id = rewardId(spec);
  const existing = await readReward(config, userId, id);
  if (existing) return existing;
  const row: RewardEntitlement = { id, userId, kind: 'reward-entitlement', schemaVersion: 1,
    spec, recordedAt: now, status: 'pending', attempts: 0, lastAttemptAt: 0, ttl: -1 };
  const fence = await guestActivityFence(config, userId);
  if (fence.length) return ensureGuestReward(config, row, fence);
  try { await container(config).items.create(row); }
  catch (error) { if (!isConflictError(error)) throw error; }
  const saved = await readReward(config, userId, id);
  if (!saved) throw new Error('Reward entitlement not readable after creation.');
  return saved;
}
async function ensureGuestReward(config: ApiConfig, row: RewardEntitlement, fence: OperationInput[]): Promise<RewardEntitlement> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const guard = attempt === 0 ? fence : await guestActivityFence(config, row.userId);
    if (await writePlayerOwnerBatch(config, row.userId, [...guard, { operationType: 'Create', resourceBody: JSON.parse(JSON.stringify(row)) }])) return row;
    const winner = await readReward(config, row.userId, row.id);
    if (winner) return winner;
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Reward entitlement changed; retry.');
}
export async function recordWeeklyCupEntitlement(config: ApiConfig, userId: string, week: number, now: number, completedAt?: number): Promise<void> {
  await requireRegisteredReward(config, userId);
  const definition = weeklyCup(week);
  if (completedAt !== undefined && (!Number.isSafeInteger(completedAt) || completedAt < definition.startsAt || completedAt >= definition.endsAt || completedAt > now)) throw new Error('Invalid weekly completion time.');
  await ensureReward(config, userId, { source: 'weekly-cup', week, outfitId: definition.reward, ...(completedAt === undefined ? {} : { completedAt }) }, now);
}
/** Current quest counts in progress are themselves durable eligibility evidence.
 * Copy completed unclaimed old periods BEFORE any mutation can roll them over.
 * A crash after the copy leaves both sources intact; the paint receipt ID deduplicates. */
async function preserveExpiredQuestRewards(config: ApiConfig, current: PlayerProgress, now: number): Promise<void> {
  const ids = periodIds(now);
  for (const period of ['daily', 'weekly'] as const) {
    const progress = current.ledger[period];
    if (progress.id >= ids[period]) continue;
    const earnedAt = (progress.id + (period === 'daily' ? 1 : 7)) * 86_400_000 - 1;
    for (const reward of claimableRewards(progress, period)) {
      await ensureReward(config, current.userId, { source: 'quest', period, periodId: progress.id, reward, earnedAt }, now);
    }
  }
}
async function readOutfitReceipt(config: ApiConfig, row: RewardEntitlement): Promise<OutfitReceipt | null> {
  const id = `grant:${row.id}`;
  try {
    const { resource } = await container(config).item(id, row.userId).read<OutfitReceipt>();
    if (!resource) return null;
    if (row.spec.source !== 'weekly-cup' || resource.id !== id || resource.userId !== row.userId ||
        resource.kind !== 'reward-grant' || resource.entitlementId !== row.id ||
        resource.outfitId !== row.spec.outfitId || !Number.isSafeInteger(resource.grantedAt)) throw new Error('Invalid outfit reward receipt.');
    return resource;
  } catch (error) { if (isNotFoundError(error)) return null; throw error; }
}
async function deliverOutfit(config: ApiConfig, row: RewardEntitlement, now: number): Promise<number> {
  await requireRegisteredReward(config, row.userId);
  if (row.spec.source !== 'weekly-cup' || !isCollectibleOutfit(row.spec.outfitId)) throw new Error('Invalid outfit entitlement.');
  const outfitId = row.spec.outfitId;
  for (let attempt = 0; attempt < 5; attempt++) {
    const duplicate = await readOutfitReceipt(config, row);
    if (duplicate) return duplicate.grantedAt;
    const current = await readProgress(config, row.userId);
    if (!current) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.');
    const next = grantVerifiedOutfit(current, outfitId);
    const document = nextDocument(current, next);
    const receipt: OutfitReceipt = { id: `grant:${row.id}`, userId: row.userId, kind: 'reward-grant',
      entitlementId: row.id, outfitId, grantedAt: now, ttl: -1 };
    if (await commitReceipt(config, current, receipt, document)) return now;
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Reward inventory changed; retry.');
}
async function deliverReward(config: ApiConfig, row: RewardEntitlement, now: number): Promise<void> {
  if (row.status === 'granted') return;
  if (row.spec.source === 'weekly-cup' && now < weeklyCup(row.spec.week).endsAt) throw new HttpError(HTTP_STATUS.conflict, 'Weekly Cup reward unlocks after the season ends.');
  let grantedAt: number;
  if (row.spec.source === 'weekly-cup') grantedAt = await deliverOutfit(config, row, now);
  else {
    const spec = row.spec;
    const sourceId = `quest:${spec.period}:${spec.periodId}:${spec.reward}`;
    const featured = await resolveFeaturedPaintCar(config, spec.earnedAt);
    const result = await changeProgressWithReceipt(config, row.userId, current => {
      const count = rewardCans(spec.period, spec.reward);
      if (current.ledger.balance > Number.MAX_SAFE_INTEGER - count) throw new HttpError(HTTP_STATUS.conflict, 'Inventory limit reached.');
      const inventory = addRandomCans(current.ledger.inventory, count, paintDraw,
        featured, spec.period === 'weekly');
      // Mark the old period claimed if it has not yet been rolled over.
      const old = current.ledger[spec.period];
      const ledger = { ...current.ledger, inventory, balance: paintTotal(inventory),
        ...(old.id === spec.periodId ? { [spec.period]: markQuestClaimed(old, spec.reward) } : {}) };
      return { ...current, ledger };
    }, { type: 'quest-reward', sourceId, earnedAt: spec.earnedAt }, now);
    if (!result.transaction) throw new Error('Reward delivery missing paint receipt.');
    grantedAt = result.transaction.timestamp;
  }
  await settleRewardProjection(config, row, now, grantedAt);
}
/** Conditional projection updates share the identity transaction for guests;
 * background processing must never advance the activity timestamp. */
async function replaceRewardProjection(config: ApiConfig, latest: RewardEntitlement, document: RewardEntitlement): Promise<boolean> {
  const etag = requireRewardEtag(latest._etag);
  const fence = await guestActivityFence(config, latest.userId);
  if (fence.length) return writePlayerOwnerBatch(config, latest.userId, [...fence,
    { operationType: 'Replace', id: latest.id, ifMatch: etag, resourceBody: JSON.parse(JSON.stringify(document)) }]);
  try {
    await container(config).item(latest.id, latest.userId).replace(document,
      { accessCondition: { type: 'IfMatch', condition: etag } });
    return true;
  } catch (error) { if (isPreconditionFailedError(error)) return false; throw error; }
}

async function settleRewardProjection(config: ApiConfig, row: RewardEntitlement, now: number, grantedAt: number): Promise<void> {
  // The authoritative receipt and inventory were committed atomically.
  for (let attempt = 0; attempt < 5; attempt++) {
    const latest = await readReward(config, row.userId, row.id);
    if (!latest) throw new Error('Reward entitlement disappeared.');
    if (latest.status === 'granted') return;
    const { _etag, lastFailure: _lastFailure, ...document } = latest;
    if (await replaceRewardProjection(config, latest, { ...document, status: 'granted',
      grantedAt: Math.max(grantedAt, latest.recordedAt), attempts: (latest.attempts ?? 0) + 1, lastAttemptAt: now })) return;
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Reward status changed; retry.');
}
async function recordRewardFailure(config: ApiConfig, row: RewardEntitlement, now: number, error: unknown): Promise<void> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const latest = await readReward(config, row.userId, row.id);
    if (!latest) throw new Error('Reward entitlement disappeared.');
    if (latest.status === 'granted') return;
    const { _etag, ...document } = latest;
    if (await replaceRewardProjection(config, latest, { ...document, attempts: (latest.attempts ?? 0) + 1,
      lastAttemptAt: now, lastFailure: error instanceof HttpError && error.status === 409 ? 'conflict' : 'unavailable' })) return;
  }
  throw new HttpError(HTTP_STATUS.conflict, 'Reward failure status changed; retry.');
}
export async function deliverWeeklyCupEntitlement(config: ApiConfig, userId: string, week: number, _now: number): Promise<string | null> {
  const row = await readReward(config, userId, `reward:cup:${week}`);
  if (!row) return null;
  // Legacy participation grants are retired; existing documents remain auditable.
  return null;
}
async function rewardRows(config: ApiConfig, userId: string, pendingOnly: boolean, _now = Date.now()): Promise<RewardEntitlement[]> {
  const result = await withCosmosRetry(() => container(config).items.query<RewardEntitlement>({
    query: 'SELECT TOP 26 * FROM c WHERE c.kind = @kind AND c.userId = @user' +
      (pendingOnly ? ' AND c.status = @status AND c.spec.source = "quest" ORDER BY c.lastAttemptAt ASC' : ' ORDER BY c.recordedAt DESC'),
    parameters: [{ name: '@kind', value: 'reward-entitlement' }, { name: '@user', value: userId },
      ...(pendingOnly ? [{ name: '@status', value: 'pending' }] : [])],
  }, { partitionKey: userId, maxItemCount: 26 }).fetchAll());
  return result.resources.map(row => validateReward(row, userId, row.id));
}
export async function inspectRewardIntegrity(config: ApiConfig, userId: string, audit = true, now = Date.now()) {
  // These are independent, partition-scoped reads of the post-delivery state.
  // Do not serialize them; receipt delivery and expired-quest preservation
  // have already finished before reconciliation calls this inspector.
  const [current, rows, pending] = await Promise.all([
    readProgress(config, userId),
    rewardRows(config, userId, false),
    rewardRows(config, userId, true, now),
  ]);
  const missing = audit ? await auditRewardReceipts(config, userId, current, rows.slice(0, 25)) : null;
  return { sampled: Math.min(rows.length, 25), complete: rows.length <= 25, pending: Math.min(pending.length, 25),
    pendingMore: pending.length > 25, audited: audit, missingReceipts: missing?.missingReceipts ?? null, missingOutfits: missing?.missingOutfits ?? null,
    inventoryRevision: current?.revision ?? null,
    currentQuestEntitlements: current ? claimableRewards(current.ledger.daily, 'daily').length + claimableRewards(current.ledger.weekly, 'weekly').length : 0,
    completedSeasonal: current?.seasonalProgress?.filter(event => event.completed).length ?? 0,
    recent: rows.slice(0, 25).map(row => ({ id: row.id, source: row.spec.source, status: row.status,
      recordedAt: row.recordedAt, grantedAt: row.grantedAt ?? null, attempts: row.attempts ?? 0,
      lastFailure: row.lastFailure ?? null,
      label: row.spec.source === 'weekly-cup' ? row.spec.outfitId : `${row.spec.period} ${row.spec.reward}` })),
  };
}
async function auditRewardReceipts(config: ApiConfig, userId: string, current: Awaited<ReturnType<typeof readProgress>>, rows: readonly RewardEntitlement[]) {
  let missingReceipts = 0;
  let missingOutfits = 0;
  for (const row of rows) {
    if (row.status !== 'granted') continue;
    if (row.spec.source === 'weekly-cup') {
      if (!await readOutfitReceipt(config, row)) missingReceipts++;
      if (!current?.ownedOutfits.includes(row.spec.outfitId)) missingOutfits++;
    } else if (!await readPaintTransaction(config, userId, `paint:${row.id.slice('reward:'.length)}`)) missingReceipts++;
  }
  if (current) missingOutfits += current.seasonalProgress?.filter(event => event.completed && event.rewardOutfitId && !current.ownedOutfits.includes(event.rewardOutfitId)).length ?? 0;
  return { missingReceipts, missingOutfits };
}
export async function reconcileRewardEntitlements(config: ApiConfig, userId: string, now: number) {
  const current = await readProgress(config, userId);
  if (!current) throw new HttpError(HTTP_STATUS.conflict, 'Initialize your inventory first.');
  await preserveExpiredQuestRewards(config, current, now);
  const pending = await rewardRows(config, userId, true, now);
  let recovered = 0, failed = 0;
  for (const row of pending.slice(0, 25)) {
    try { await deliverReward(config, row, now); recovered++; }
    catch (error) { await recordRewardFailure(config, row, now, error); failed++; }
  }
  return { recovered, failed, ...(await inspectRewardIntegrity(config, userId, false, now)) };
}
