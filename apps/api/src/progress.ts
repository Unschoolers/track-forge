import { COMMUNITY_POLICY_VERSION } from '../../../src/domain/community/publicContentPolicy.js';
import { VINTAGE_SKIN_ID, STOCK_VEHICLE_ID, type VintageSkinState } from '../../../src/domain/progression/vehicleSkins.js';
import { awardOutfit, type RacerCardAward } from '../../../src/domain/progression/racerCards.js';
import { randomInt } from "node:crypto";
import { CAR_IDS, isCarId } from "../../../src/domain/carId.js";
import { HttpError } from "./http.js";
import { canEquipOutfit, defaultOutfitSelections, defaultOutfit, isCollectibleOutfit, isRetiredParticipationOutfit, MAX_COLLECTIBLE_OUTFITS, type OutfitSelection } from "../../../src/domain/progression/outfits.js";
import { decodePaintGarage, decodePaintInventory, isPaintColor, paintTotal, selectCarPaint, convertPaintCans, nextPaintRarity, PAINT_CONVERSION_COST } from "../../../src/domain/progression/carPaint.js";
import { advanceQuests, claimQuestReward, newQuestLedger, refreshQuestLedger, rewardCans, QUEST_REWARDS, type QuestClaim, type QuestEvent, type QuestLedger } from "../../../src/domain/progression/quests.js";

import { emptyDriverProgress, publicDriverProgress, type DriverProgress } from './driverProgress.js';
import type { SeasonalProgress } from './seasonalProgress.js';
import type { AvatarReward } from '../../../src/domain/progression/seasonalFeature.js';
import { decodeLiveChallenge, type LiveEventProgress } from '../../../src/domain/progression/liveChallenge.js';

export interface PlayerProgress {
  id: "progress";
  userId: string;
  schemaVersion: 1;
  ledger: QuestLedger;
  ownedOutfits: string[];
  equippedOutfits?: OutfitSelection;
  vintageSkin?: VintageSkinState;
  legacyImported: boolean;
  revision: number;
  activityWeek: number;
  activityIds: string[];
  seasonalProgress?: SeasonalProgress[];
  liveEventProgress?: LiveEventProgress[];
  paintSequence?: number;
  racerCards?: RacerCardAward[];
  driverProgress?: DriverProgress;
  communityPolicyAcceptance?: { version: string; acceptedAt: number };
}

export function decodeLiveEventProgress(value: unknown): LiveEventProgress[] | null {
  if (!Array.isArray(value) || value.length > 128) return null
  const events: LiveEventProgress[] = []
  for (const raw of value) {
    if (!object(raw) || typeof raw.id !== 'string' || !/^[A-Za-z0-9:_-]{1,128}$/.test(raw.id) ||
        typeof raw.title !== 'string' || !raw.title.trim() || raw.title.length > 100 ||
        typeof raw.startsAt !== 'number' || !Number.isSafeInteger(raw.startsAt) || raw.startsAt < 0 ||
        typeof raw.count !== 'number' || !Number.isSafeInteger(raw.count) || raw.count < 0 ||
        typeof raw.claimed !== 'boolean') return null
    const challenge = decodeLiveChallenge(raw.challenge)
    if (!challenge || raw.count > challenge.target || events.some(event => event.id === raw.id)) return null
    events.push({ id: raw.id, title: raw.title, startsAt: raw.startsAt, challenge, count: raw.count, claimed: raw.claimed })
  }
  return events
}

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createProgress(userId: string, now: number, legacy?: unknown): PlayerProgress {
  let ledger = newQuestLedger(now);
  if (legacy !== undefined) {
    if (!object(legacy) || legacy.version !== 3) throw new HttpError(400, "Expected a version 3 legacy ledger.");
    const inventory = decodePaintInventory(legacy.inventory);
    const garage = legacy.paintGarage === undefined ? {} : decodePaintGarage(legacy.paintGarage);
    if (!inventory || !garage || legacy.balance !== paintTotal(inventory)) throw new HttpError(400, "Invalid legacy inventory.");
    // Legacy balances and acquired paints are preserved, but claims/progress are not
    // accepted as evidence of verified activity. Imported data is not proof of play.
    ledger = { ...ledger, inventory, balance: paintTotal(inventory), paintGarage: garage };
  }
  return { id: "progress", userId, schemaVersion: 1, ledger, ownedOutfits: [], legacyImported: legacy !== undefined,
    revision: 1, activityWeek: ledger.weekly.id, activityIds: [] };
}

export function refreshProgress(current: PlayerProgress, now: number): PlayerProgress {
  const ledger = refreshQuestLedger(current.ledger, now);
  if (ledger === current.ledger) return current;
  return { ...current, ledger, ...(ledger.weekly.id !== current.activityWeek ? { activityWeek: ledger.weekly.id, activityIds: [] } : {}) };
}

export function decodeQuestClaim(body: unknown): QuestClaim {
  if (!object(body) || (body.period !== "daily" && body.period !== "weekly") ||
    typeof body.periodId !== "number" || !Number.isSafeInteger(body.periodId) ||
    !QUEST_REWARDS.some(reward => reward === body.reward)) throw new HttpError(400, "Invalid quest claim.");
  return body as unknown as QuestClaim;
}

export function claimReward(current: PlayerProgress, now: number, body: unknown): PlayerProgress {
  const claim = decodeQuestClaim(body);
  const refreshed = refreshProgress(current, now);
  if (refreshed.ledger.balance > Number.MAX_SAFE_INTEGER - rewardCans(claim.period, claim.reward)) throw new HttpError(409, "Inventory limit reached.");
  const ledger = claimQuestReward(refreshed.ledger, now, claim,
    () => randomInt(2 ** 32) / 2 ** 32);
  return ledger === refreshed.ledger ? refreshed : { ...refreshed, ledger };
}

export function equipPaint(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!object(body) || !isCarId(body.car) || (body.choice !== "factory" && !isPaintColor(body.choice))) {
    throw new HttpError(400, "Invalid car or paint.");
  }
  const selected = selectCarPaint(current.ledger.paintGarage, current.ledger.inventory, body.car, body.choice);
  if (!selected) throw new HttpError(409, "Not enough matching cans or paint unavailable.");
  if (selected.inventory === current.ledger.inventory && selected.garage === current.ledger.paintGarage) return current;
  return { ...current, ledger: { ...current.ledger, inventory: selected.inventory,
    balance: paintTotal(selected.inventory), paintGarage: selected.garage } };
}

export function decodePaintConversion(body: Record<string, unknown>) {
  if (Object.keys(body).length !== 3 || !isCarId(body.car) || !isPaintColor(body.color) ||
      !nextPaintRarity(body.car, body.color) || typeof body.expectedRevision !== 'number' ||
      !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1)
    throw new HttpError(400, 'Invalid paint conversion.');
  return { car: body.car, color: body.color, expectedRevision: body.expectedRevision };
}

export function exchangePaint(current: PlayerProgress, command: ReturnType<typeof decodePaintConversion>): PlayerProgress {
  requireRevision(current, command);
  const inventory = convertPaintCans(current.ledger.inventory, command.car, command.color);
  if (!inventory) throw new HttpError(409, `You need ${PAINT_CONVERSION_COST} matching paint cans to convert.`);
  return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } };
}

/** A stale cosmetic selection must not overwrite another device's newer choice. */
export function requireRevision(current: PlayerProgress, body: unknown): void {
  if (!object(body) || typeof body.expectedRevision !== "number" || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) {
    throw new HttpError(400, "Expected inventory revision.");
  }
  if (current.revision !== body.expectedRevision) throw new HttpError(409, "Inventory changed; refresh before retrying.");
}

export function grantVintageSkin(current: PlayerProgress): PlayerProgress {
  return current.vintageSkin ? current : { ...current, vintageSkin: 'owned' };
}

export function equipOutfit(current: PlayerProgress, body: unknown): PlayerProgress {
  // Reuse the revision-checked cosmetic endpoint, but keep vehicle and racer selections independent.
  if (object(body) && (body.outfitId === VINTAGE_SKIN_ID || body.outfitId === STOCK_VEHICLE_ID)) {
    if (body.car !== 'yellow' || body.revealWeek !== undefined || !current.vintageSkin) throw new HttpError(400, 'Vehicle skin is not owned for this car.');
    const vintageSkin = body.outfitId === VINTAGE_SKIN_ID ? 'equipped' : 'owned';
    return current.vintageSkin === vintageSkin ? current : { ...current, vintageSkin };
  }
  if (!object(body) || !isCarId(body.car) || !canEquipOutfit(body.car, body.outfitId, current.ownedOutfits)) {
    throw new HttpError(400, "Outfit is not owned for this car.");
  }
  // A new avatar replaces the account's entire previous avatar selection atomically.
  const equippedOutfits = defaultOutfitSelections({ [body.car]: body.outfitId }, current.ownedOutfits);
  const selected = CAR_IDS.every(car => (current.equippedOutfits?.[car] ?? defaultOutfit(car)) === equippedOutfits[car])
    ? current : { ...current, equippedOutfits };
  if (body.revealWeek === undefined) return selected;
  const card = current.racerCards?.find(award => award.week === body.revealWeek);
  if (!card || awardOutfit(card) !== body.outfitId) throw new HttpError(404, "Racer card unavailable.");
  return acknowledgeRacerCard(selected, { week: card.week });
}

/** Internal only: callers must authorize a server-selected collectible.
 * Permanent ownership is independent of seasons. Never forward an arbitrary client ID. */
export function grantCollectibleOutfit(current: PlayerProgress, id: string): PlayerProgress {
  if (!isCollectibleOutfit(id)) throw new Error("Invalid collectible outfit ID.");
  if (current.ownedOutfits.includes(id)) return current;
  if (current.ownedOutfits.length >= MAX_COLLECTIBLE_OUTFITS) throw new HttpError(409, "Outfit storage limit reached.");
  return { ...current, ownedOutfits: [...current.ownedOutfits, id] };
}

export function grantRacerCard(current: PlayerProgress, award: RacerCardAward): PlayerProgress {
  if (current.racerCards?.some(card => card.week === award.week)) return current;
  if ((current.racerCards?.length ?? 0) >= 4096) throw new HttpError(409, "Card history limit reached.");
  return { ...grantCollectibleOutfit(current, awardOutfit(award)), racerCards: [...(current.racerCards ?? []), award] };
}

export function acknowledgeRacerCard(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!object(body) || !current.racerCards?.some(card => card.week === body.week)) {
    throw new HttpError(404, "Racer card unavailable.");
  }
  if (current.racerCards.some(card => card.week === body.week && card.revealed)) return current;
  return { ...current, racerCards: current.racerCards.map(card => card.week === body.week ? { ...card, revealed: true } : card) };
}

/** Existing verified seasonal/purchase callers retain their original boundary. */
export const grantVerifiedOutfit = grantCollectibleOutfit;

/** Internal-only boundary: callers must have independently verified the activity.
 * Never register a public HTTP endpoint that forwards a client-supplied QuestEvent. */
export function recordVerifiedActivity(current: PlayerProgress, now: number, activityId: string, event: QuestEvent): PlayerProgress {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(activityId)) throw new Error("Invalid verified activity ID");
  const refreshed = refreshProgress(current, now);
  if (refreshed.activityIds.includes(activityId)) return refreshed;
  const ledger = advanceQuests(refreshed.ledger, now, event);
  if (ledger === refreshed.ledger) return refreshed;
  return { ...refreshed, ledger, activityIds: [...refreshed.activityIds, activityId] };
}

export function acceptCommunityPolicy(current: PlayerProgress, version: unknown, now: number): PlayerProgress {
  if (version !== COMMUNITY_POLICY_VERSION) throw new HttpError(409, 'Accept the current community rules in the latest Track Forge.');
  if (current.communityPolicyAcceptance?.version === version) return current;
  return { ...current, communityPolicyAcceptance: { version, acceptedAt: now } };
}

export function publicProgress(current: PlayerProgress) {
  const avatarRewards = earnedSeasonalAvatars(current);
  return { ledger: current.ledger, ownedOutfits: current.ownedOutfits.filter(id => !isRetiredParticipationOutfit(id)),
    equippedOutfits: defaultOutfitSelections(current.equippedOutfits, current.ownedOutfits), revision: current.revision,
    ...(current.vintageSkin === undefined ? {} : { vintageSkin: current.vintageSkin }),
    driverProgress: publicDriverProgress(current.driverProgress ?? emptyDriverProgress()),
    legacyImported: current.legacyImported, ...(current.racerCards ? { racerCards: current.racerCards } : {}),
    ...(avatarRewards.length ? { avatarRewards } : {}) };
}

/** Read-only presentation metadata; legacy completed events keep a Common reveal. */
function earnedSeasonalAvatars(current: PlayerProgress): AvatarReward[] {
  const rewards = new Map<string, AvatarReward>()
  for (const event of current.seasonalProgress ?? []) {
    const id = event.rewardOutfitId
    if (!event.completed || !id || !current.ownedOutfits.includes(id) || isRetiredParticipationOutfit(id)) continue
    rewards.set(id, event.avatarReward ?? { outfitId: id, label: id.split(':')[1] ?? id, rarity: 'Common' })
  }
  return [...rewards.values()]
}
