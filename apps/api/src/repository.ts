import { CosmosClient } from "@azure/cosmos";
import { ManagedIdentityCredential } from "@azure/identity";
import type { ApiConfig } from "./config.js";
import { HttpError } from "./http.js";
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from "./cosmosErrors.js";
import { createProgress, grantVerifiedOutfit, recordVerifiedActivity, type PlayerProgress } from "./progress.js";
import type { QuestEvent } from "../../../src/domain/progression/quests.js";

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
    const document: PlayerProgress = { id: next.id, userId: next.userId, schemaVersion: next.schemaVersion,
      ledger: next.ledger, ownedOutfits: next.ownedOutfits, equippedOutfits: next.equippedOutfits, legacyImported: next.legacyImported,
      revision: current.revision + 1, activityWeek: next.activityWeek, activityIds: next.activityIds };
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

/** Called by a future server-side race/track verifier, not by a client route. */
export function commitVerifiedActivity(config: ApiConfig, userId: string, now: number, id: string, event: QuestEvent) {
  return changeProgress(config, userId, current => recordVerifiedActivity(current, now, id, event));
}

/** Future verified event/purchase integration; never directly callable by HTTP clients. */
export function commitVerifiedOutfit(config: ApiConfig, userId: string, outfitId: string) {
  return changeProgress(config, userId, current => grantVerifiedOutfit(current, outfitId));
}
