import { auditPaintWallet, summarizePaintEconomy, type PaintWalletAudit, type PaintEconomyTotals } from '../../../src/domain/progression/paintEconomyAudit.js';
import { paintDelta, decodePaintTransaction, type PaintTransaction, type PaintTransactionType, type PaintHistoryPage } from '../../../src/domain/progression/paintTransaction.js';
import { createPaintInventory, decodePaintInventory, paintTotal, getCarPaint, PAINT_IDS } from '../../../src/domain/progression/carPaint.js';
import { CAR_IDS } from '../../../src/domain/carId.js';
import { cosmosContainer } from "./cloudCosmos.js";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http.js";
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from "./cosmosErrors.js";
import { createProgress, grantVerifiedOutfit, recordVerifiedActivity, type PlayerProgress } from "./progress.js";
import { advanceSeasonal, readSeasonalCatalog } from "./seasonal.js";
import { activityReceipt, requireCurrentActivity, type ActivityReceipt, type VerifiedActivity } from "./verifiedActivity.js";

function container(config: ApiConfig) { return cosmosContainer(config, "players"); }

/** Read only container metadata. No player item reads, writes, or test records. */
export async function checkPlayersConnectivity(config: ApiConfig): Promise<void> {
  const { resource } = await container(config).read();
  if (!resource || resource.id !== "players" || resource.partitionKey?.paths?.length !== 1 ||
      resource.partitionKey.paths[0] !== "/userId") {
    throw new Error("Unexpected Track Forge players container configuration.");
  }
}

type StoredProgress = PlayerProgress & { _etag?: string };
export async function readProgress(config: ApiConfig, userId: string): Promise<StoredProgress | null> {
  try {
    const { resource } = await withCosmosRetry(() => container(config).item("progress", userId).read<StoredProgress>());
    if (!resource) return null;
    if (resource.schemaVersion !== 1 || resource.userId !== userId || resource.id !== "progress" || !resource._etag || !Number.isSafeInteger(resource.revision) || resource.revision < 1) {
      throw new Error("Invalid Track Forge progress document.");
    }
    if (resource.paintSequence !== undefined && (!Number.isSafeInteger(resource.paintSequence) || resource.paintSequence < 1)) throw new Error("Invalid paint ledger sequence.");
    return resource;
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
  const proposed = createProgress(userId, now, legacy);
  try {
    const result = await container(config).items.create(proposed);
    if (!result.resource) throw new Error("Progress initialization returned no resource.");
    return proposed;
  } catch (error) {
    if (!isConflictError(error)) throw error;
    const winner = await readProgress(config, userId);
    if (!winner) throw error;
    return winner;
  }
}

type StoredPaintTransaction = PaintTransaction & { userId: string };
type EconomyCommand = { type: 'quest-reward'; sourceId: string } | { type: 'paint-purchase'; sourceId: string };

function entry(current: PlayerProgress, next: PlayerProgress, now: number, type: PaintTransactionType, sourceId: string): StoredPaintTransaction {
  const sequence = (current.paintSequence ?? 0) + 1;
  return { id: 'paint:' + sourceId, userId: current.userId, kind: 'paint-transaction', schemaVersion: 1,
    economyVersion: 1, sequence, timestamp: now, type, sourceId,
    delta: paintDelta(type === 'opening-balance' ? createPaintInventory() : current.ledger.inventory, next.ledger.inventory),
    ...(type === 'opening-balance' && current.legacyImported ? { legacyImported: true } : {}) };
}

export async function listPaintTransactions(config: ApiConfig, userId: string, now: number, before?: number): Promise<PaintHistoryPage> {
  const progress = await ensurePaintLedger(config, userId, now);
  if (!progress) return { items: [] };
  return readPaintHistoryPage(config, userId, before ?? (progress.paintSequence ?? 0) + 1);
}

async function readPaintHistoryPage(config: ApiConfig, userId: string, upper: number): Promise<PaintHistoryPage> {
  const result = await withCosmosRetry(() => container(config).items.query<StoredPaintTransaction>({
    query: 'SELECT TOP 26 * FROM c WHERE c.kind = @kind AND c.userId = @user AND c.sequence < @before ORDER BY c.sequence DESC',
    parameters: [{ name: '@kind', value: 'paint-transaction' }, { name: '@user', value: userId }, { name: '@before', value: upper }],
  }, { partitionKey: userId, maxItemCount: 26 }).fetchAll());
  const items = result.resources.map(raw => {
    const tx = decodePaintTransaction(raw);
    if (!tx || raw.userId !== userId || tx.sequence >= upper) throw new Error('Invalid paint ledger history.');
    return tx;
  });
  if (items.length > 26 || items.some((tx, index) => index > 0 && tx.sequence >= (items[index - 1]?.sequence ?? 0))) {
    throw new Error('Invalid paint ledger order.');
  }
  const page = items.slice(0, 25);
  const last = page.at(-1);
  return { items: page, ...(items.length > 25 && last ? { nextBefore: last.sequence } : {}) };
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

async function readPaintTransaction(config: ApiConfig, userId: string, id: string): Promise<PaintTransaction | null> {
  try {
    const { resource } = await container(config).item(id, userId).read<StoredPaintTransaction>();
    if (!resource) return null;
    const decoded = decodePaintTransaction(resource);
    if (!decoded || resource.userId !== userId || decoded.id !== id) throw new Error('Invalid paint transaction.');
    return decoded;
  } catch (error) { if (isNotFoundError(error)) return null; throw error; }
}

/** Shared atomic receipt + ETag-protected projection commit. Unknown outcomes must be retried by stable ID. */
async function commitReceipt(config: ApiConfig, current: StoredProgress, receipt: { id: string; userId: string }, document: PlayerProgress): Promise<boolean> {
  try {
    const result = await container(config).items.batch([
      { operationType: 'Create', resourceBody: { ...receipt } },
      { operationType: 'Replace', id: 'progress', ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) },
    ], current.userId);
    const statuses = result.result?.map(operation => operation.statusCode) ?? [];
    if (statuses.length === 2 && statuses.every(code => code >= 200 && code < 300)) return true;
    if (statuses.includes(409) || statuses.includes(412)) return false;
    throw new Error('Receipt transaction failed: ' + statuses.join(','));
  } catch (error) {
    const cause = error instanceof Error ? error.cause : undefined;
    if (isConflictError(error) || isPreconditionFailedError(error) || isConflictError(cause) || isPreconditionFailedError(cause)) return false;
    throw error;
  }
}

/** Lazy, idempotent opening balance; preserves existing revision and ownership. */
export async function ensurePaintLedger(config: ApiConfig, userId: string, now: number): Promise<StoredProgress | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readProgress(config, userId);
    if (!current || current.paintSequence !== undefined) return current;
    const inventory = decodePaintInventory(current.ledger.inventory);
    if (!inventory || current.ledger.balance !== paintTotal(inventory)) throw new Error('Invalid opening paint inventory.');
    const opening = entry(current, current, now, 'opening-balance', 'opening');
    const document = { ...nextDocument(current, current), revision: current.revision, paintSequence: 1 };
    if (await commitReceipt(config, current, opening, document)) {
      const stored = await readProgress(config, userId);
      if (!stored?.paintSequence) throw new Error('Opening balance not available after commit.');
      return stored;
    }
  }
  throw new HttpError(409, 'Ledger initialization changed; retry.');
}

export async function changeProgress(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress, economy?: EconomyCommand, now = Date.now()): Promise<PlayerProgress> {
  return (await changeProgressWithReceipt(config, userId, change, economy, now)).progress;
}

export async function changeProgressWithReceipt(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress, economy?: EconomyCommand, now = Date.now()): Promise<{ progress: PlayerProgress; transaction?: PaintTransaction }> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const duplicate = economy?.type === 'quest-reward' ? await readPaintTransaction(config, userId, 'paint:' + economy.sourceId) : null;
    const current = await ensurePaintLedger(config, userId, now);
    if (!current) throw new HttpError(409, "Initialize your inventory first.");
    if (duplicate) return { progress: current, transaction: duplicate };
    const next = change(current);
    if (next.userId !== userId || next.id !== "progress") throw new Error("Progress partition identity cannot change.");
    if (next === current) return { progress: current };
    const document = nextDocument(current, next);
    const delta = paintDelta(current.ledger.inventory, document.ledger.inventory);
    if (Object.keys(delta).length) {
      // Only explicit quest rewards and permanent paint unlocks may change balances.
      let command = economy;
      if (!command) {
        const unlocks = CAR_IDS.flatMap(car => getCarPaint(document.ledger.paintGarage, car).owned
          .filter(color => !getCarPaint(current.ledger.paintGarage, car).owned.includes(color))
          .map(color => car + ':' + color));
        if (unlocks.length === 1 && PAINT_IDS.every(color => (delta[color] ?? 0) <= 0)) command = { type: 'paint-purchase', sourceId: 'unlock:' + unlocks[0] };
      }
      if (!command || (command.type === 'quest-reward' ? PAINT_IDS.some(color => (delta[color] ?? 0) < 0) : PAINT_IDS.some(color => (delta[color] ?? 0) > 0))) throw new Error('Unclassified inventory change.');
      const transaction = entry(current, document, now, command.type, command.sourceId);
      document.paintSequence = transaction.sequence;
      const publicTransaction = decodePaintTransaction(transaction);
      if (!publicTransaction) throw new Error('Invalid proposed paint transaction.');
      if (await commitReceipt(config, current, transaction, document)) return { progress: document, transaction: publicTransaction };
      continue;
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
  throw new HttpError(409, "Inventory changed; retry.");
}

function nextDocument(current: PlayerProgress, next: PlayerProgress): PlayerProgress {
  return { id: next.id, userId: next.userId, schemaVersion: next.schemaVersion,
    ledger: next.ledger, ownedOutfits: next.ownedOutfits, equippedOutfits: next.equippedOutfits,
    legacyImported: next.legacyImported, revision: current.revision + 1,
    activityWeek: next.activityWeek, activityIds: next.activityIds, seasonalProgress: next.seasonalProgress,
    ...(current.paintSequence === undefined ? {} : { paintSequence: current.paintSequence }) };
}

async function readReceipt(config: ApiConfig, receipt: ActivityReceipt): Promise<ActivityReceipt | null> {
  try {
    const { resource } = await container(config).item(receipt.id, receipt.userId).read<ActivityReceipt>();
    if (!resource) return null;
    if (resource.kind !== receipt.kind || resource.id !== receipt.id || resource.userId !== receipt.userId ||
        resource.fingerprint !== receipt.fingerprint) throw new HttpError(409, "Verified activity ID was reused with different facts.");
    return resource;
  } catch (error) {
    if (isNotFoundError(error)) return null;
    throw error;
  }
}

/** Internal only. Receipt creation and conditional progress replacement commit
 * in one logical-partition transaction. A retry after an ambiguous commit is safe. */
export async function commitVerifiedActivity(config: ApiConfig, userId: string, now: number, activity: VerifiedActivity, casual = false): Promise<PlayerProgress> {
  if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(404, 'Not found.');
  const receipt = activityReceipt(userId, activity, now, casual);
  const catalog = readSeasonalCatalog();
  for (let attempt = 0; attempt < 5; attempt++) {
    // Read receipt before progress so an acknowledged receipt cannot return a snapshot
    // from before its transaction on the same session.
    const duplicate = await readReceipt(config, receipt);
    const current = await readProgress(config, userId);
    if (!current) throw new HttpError(409, "Initialize your inventory first.");
    if (duplicate) return current;
    requireCurrentActivity(activity, now);
    const quest = recordVerifiedActivity(current, now, activity.id, activity.event);
    const next = advanceSeasonal(quest, catalog, activity.occurredAt, activity.event);
    const document = nextDocument(current, next);
    if (await commitReceipt(config, current, receipt, document)) return document;
  }
  throw new HttpError(409, "Activity transaction changed; retry the same activity ID.");
}

/** Future verified event/purchase integration; never directly callable by HTTP clients. */
export function commitVerifiedOutfit(config: ApiConfig, userId: string, outfitId: string) {
  return changeProgress(config, userId, current => grantVerifiedOutfit(current, outfitId));
}
