import { CosmosClient } from "@azure/cosmos";
import { ManagedIdentityCredential } from "@azure/identity";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http.js";
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from "./cosmosErrors.js";
import { createProgress, grantVerifiedOutfit, recordVerifiedActivity, type PlayerProgress } from "./progress.js";
import { advanceSeasonal, readSeasonalCatalog } from "./seasonal.js";
import { activityReceipt, requireCurrentActivity, type ActivityReceipt, type VerifiedActivity } from "./verifiedActivity.js";

let client: CosmosClient | undefined;
function container(config: ApiConfig) {
  const database = config.databaseId;
  client ??= new CosmosClient({ endpoint: config.cosmosEndpoint, aadCredentials: new ManagedIdentityCredential() });
  return client.database(database).container("players");
}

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

export async function changeProgress(config: ApiConfig, userId: string, change: (current: PlayerProgress) => PlayerProgress): Promise<PlayerProgress> {
  for (let attempt = 0; attempt < 5; attempt++) {
    const current = await readProgress(config, userId);
    if (!current) throw new HttpError(409, "Initialize your inventory first.");
    const next = change(current);
    if (next.userId !== userId || next.id !== "progress") throw new Error("Progress partition identity cannot change.");
    if (next === current) return current;
    const document = nextDocument(current, next);
    try {
      await container(config).item("progress", userId).replace(document, {
        accessCondition: { type: "IfMatch", condition: current._etag ?? "" }
      });
      return document;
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
    activityWeek: next.activityWeek, activityIds: next.activityIds, seasonalProgress: next.seasonalProgress };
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
export async function commitVerifiedActivity(config: ApiConfig, userId: string, now: number, activity: VerifiedActivity): Promise<PlayerProgress> {
  if (process.env.TRACKFORGE_ENABLED !== 'true') throw new HttpError(404, 'Not found.');
  const receipt = activityReceipt(userId, activity, now);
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
    try {
      const result = await container(config).items.batch([
        { operationType: "Create", resourceBody: { ...receipt } },
        { operationType: "Replace", id: "progress", ifMatch: current._etag, resourceBody: JSON.parse(JSON.stringify(document)) },
      ], userId);
      const statuses = result.result?.map(operation => operation.statusCode) ?? [];
      if (statuses.length === 2 && statuses.every(code => code >= 200 && code < 300)) return document;
      if (statuses.includes(409) || statuses.includes(412)) continue;
      throw new Error("Activity transaction failed: " + statuses.join(","));
    } catch (error) {
      // Some SDK batch failures wrap the underlying Cosmos status in cause.
      const cause = error instanceof Error ? error.cause : undefined;
      if (isConflictError(error) || isPreconditionFailedError(error) || isConflictError(cause) || isPreconditionFailedError(cause)) continue;
      // Never guess whether an unknown failure committed. Caller may retry the same ID.
      throw error;
    }
  }
  throw new HttpError(409, "Activity transaction changed; retry the same activity ID.");
}

/** Future verified event/purchase integration; never directly callable by HTTP clients. */
export function commitVerifiedOutfit(config: ApiConfig, userId: string, outfitId: string) {
  return changeProgress(config, userId, current => grantVerifiedOutfit(current, outfitId));
}
