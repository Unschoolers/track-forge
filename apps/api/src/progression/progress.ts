import type { TuningObservation } from '../../../../src/domain/race/tuningAnalytics.js'
import { compatibleShopWallet } from './shopCompatibility.js'
import type { ShopPurchaseTiming } from './shopPurchaseTiming.js'
import { emptyShopWallet, type ShopWallet } from '../../../../src/domain/progression/shopWallet.js'
import { advanceForgeCupProgress, advanceForgeProgress, FORGE_PASS, FORGE_DAILY_QUESTS, forgeLevel, isForgeActive, newForgeProgress, type ForgeProgress } from '../../../../src/domain/progression/forgePass.js'
import { winterCard, winterCardOutfit } from '../../../../src/domain/progression/winterCards.js'
import { isStudioSkinId } from '../../../../src/domain/progression/vehicleSkinId.js'
import type { StudioSkinOwnership } from '../../../../src/domain/progression/vehicleOwnership.js'
import { profileAvatarOptions, selectedProfileAvatarId } from '../../../../src/domain/progression/profileAvatars.js';
import { HTTP_STATUS } from '../http/httpStatus.js'
import { SEASON_CHAMPIONSHIP } from '../../../../src/domain/progression/winterEdition.js'
import { COMMUNITY_POLICY_VERSION } from '../../../../src/domain/community/publicContentPolicy.js';
import { SLEIGH_SKIN_ID, VINTAGE_SKIN_ID, matchesVehicleSkin, VEHICLE_SKIN_SLOTS, vehicleSkinSelection, equippedVehicleSkin, type VehicleSkinId, type VintageSkinState } from '../../../../src/domain/progression/vehicleSkins.js';
import { awardOutfit, type RacerCardAward } from '../../../../src/domain/progression/racerCards.js';
import { randomInt } from "node:crypto";
import { CAR_IDS, isCarId, type CarId } from "../../../../src/domain/carId.js";
import { HttpError } from "../http/http.js";
import { canonicalOwnedOutfits, canonicalOutfit, canEquipOutfit, defaultOutfitSelections, defaultOutfit, isCollectibleOutfit, isRetiredParticipationOutfit, MAX_COLLECTIBLE_OUTFITS, type OutfitSelection } from "../../../../src/domain/progression/outfits.js";
import { paintConversionSourceId } from '../../../../src/domain/progression/paintTransaction.js'
import { decodePaintGarage, decodePaintInventory, isPaintColor, paintTotal, selectCarPaint, convertPaintCans, nextPaintRarity, isPaintConversionBatchCount, PAINT_CONVERSION_COST } from "../../../../src/domain/progression/carPaint.js";
import type { FeaturedEvent } from '../../../../src/domain/progression/featuredQuests.js'
import { advanceQuests, claimQuestReward, completedQuests, newQuestLedger, periodIds, refreshQuestLedger, rewardCans, QUEST_REWARDS, type QuestClaim, type QuestEvent, type QuestLedger } from "../../../../src/domain/progression/quests.js";

import { emptyDriverProgress, publicDriverProgress, type DriverProgress } from './driverProgress.js';
import type { DriverDriftSession } from './driverDriftCommands.js';
import type { SeasonalProgress } from './seasonalProgress.js';
import type { AvatarReward } from '../../../../src/domain/progression/seasonalFeature.js';
import type { LiveEventProgress } from '../../../../src/domain/progression/liveChallenge.js';

import { seasonSlots, winterSeason, type SeasonDefinition } from '../../../../src/domain/progression/seasonDefinition.js';
import { backgroundDefinitionForReward, type SeasonBackgroundAward } from '../../../../src/domain/progression/seasonBackground.js'
import { awardSeasonBackground } from './seasonBackgroundOwnership.js'
import { legacyCompatibleSeason } from './seasonBackgroundProjection.js'
import type { SeasonPass } from '../../../../src/domain/progression/seasonProgress.js';

export interface PlayerProgress {
  id: "progress";
  userId: string;
  schemaVersion: 1;
  ledger: QuestLedger;
  shop?: ShopWallet;
  shopTiming?: ShopPurchaseTiming;
  ownedOutfits: string[];
  equippedOutfits?: OutfitSelection;
  profileAvatarId?: string | null;
  vintageSkin?: VintageSkinState;
  monsterTruckSkin?: VintageSkinState;
  sleighSkin?: VintageSkinState;
  studioSkins?: StudioSkinOwnership;
  legacyImported: boolean;
  revision: number;
  activityWeek: number;
  activityIds: string[];
  seasonalProgress?: SeasonalProgress[];
  forgePass?: ForgeProgress;
  seasonPasses?: readonly SeasonPass[];
  backgroundAwards?: readonly SeasonBackgroundAward[];
  selectedBackgroundId?: string | null;
  liveEventProgress?: LiveEventProgress[];
  paintSequence?: number;
  racerCards?: RacerCardAward[];
  giftedAvatarRewards?: AvatarReward[];
  driverProgress?: DriverProgress;
  soloDrift?: DriverDriftSession;
  tuningUsage?: readonly TuningObservation[];
  weeklyCupXp?: Readonly<Record<string, { readonly xp: number; readonly settled: boolean }>>;
  communityPolicyAcceptance?: { version: string; acceptedAt: number };
}

export { decodeLiveEvents as decodeLiveEventProgress } from '../../../../src/domain/progression/liveEventProgress.js'

export function object(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function createProgress(userId: string, now: number, legacy?: unknown): PlayerProgress {
  let ledger = newQuestLedger(now);
  if (legacy !== undefined) {
    if (!object(legacy) || legacy.version !== 3) throw new HttpError(HTTP_STATUS.badRequest, "Expected a version 3 legacy ledger.");
    const inventory = decodePaintInventory(legacy.inventory);
    const garage = legacy.paintGarage === undefined ? {} : decodePaintGarage(legacy.paintGarage);
    if (!inventory || !garage || legacy.balance !== paintTotal(inventory)) throw new HttpError(HTTP_STATUS.badRequest, "Invalid legacy inventory.");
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
    !QUEST_REWARDS.some(reward => reward === body.reward)) throw new HttpError(HTTP_STATUS.badRequest, "Invalid quest claim.");
  return body as unknown as QuestClaim;
}

const PAINT_DRAW_RANGE = 0x1_0000_0000
export function paintDraw(): number {
  return randomInt(PAINT_DRAW_RANGE) / PAINT_DRAW_RANGE
}

export function claimReward(current: PlayerProgress, now: number, body: unknown, featured?: CarId): PlayerProgress {
  const claim = decodeQuestClaim(body);
  const refreshed = refreshProgress(current, now);
  if (refreshed.ledger.balance > Number.MAX_SAFE_INTEGER - rewardCans(claim.period, claim.reward)) throw new HttpError(HTTP_STATUS.conflict, "Inventory limit reached.");
  const ledger = claimQuestReward(refreshed.ledger, now, claim,
    paintDraw, featured);
  return ledger === refreshed.ledger ? refreshed : { ...refreshed, ledger };
}

export function equipPaint(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!object(body) || !isCarId(body.car) || (body.choice !== "factory" && !isPaintColor(body.choice))) {
    throw new HttpError(HTTP_STATUS.badRequest, "Invalid car or paint.");
  }
  const selected = selectCarPaint(current.ledger.paintGarage, current.ledger.inventory, body.car, body.choice);
  if (!selected) throw new HttpError(HTTP_STATUS.conflict, "Not enough matching cans or paint unavailable.");
  if (selected.inventory === current.ledger.inventory && selected.garage === current.ledger.paintGarage) return current;
  return { ...current, ledger: { ...current.ledger, inventory: selected.inventory,
    balance: paintTotal(selected.inventory), paintGarage: selected.garage } };
}

export function decodePaintConversion(body: Record<string, unknown>) {
  const hasBatches = Object.hasOwn(body, 'batches')
  const batches = hasBatches ? body.batches : 1
  if (!isPaintConversionBatchCount(batches)) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint conversion batch count.');
  if (body.expectedCost !== PAINT_CONVERSION_COST * batches) throw new HttpError(HTTP_STATUS.conflict, 'Paint conversion price changed. Update your game and retry.');
  if (Object.keys(body).length !== (hasBatches ? 5 : 4) || !isCarId(body.car) || !isPaintColor(body.color) ||
      !nextPaintRarity(body.car, body.color) || typeof body.expectedRevision !== 'number' ||
      !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1)
    throw new HttpError(HTTP_STATUS.badRequest, 'Invalid paint conversion.');
  const sourceId = paintConversionSourceId(body.car, body.color, body.expectedRevision, batches)
  return { car: body.car, color: body.color, expectedRevision: body.expectedRevision, batches, sourceId };
}

export function exchangePaint(current: PlayerProgress, command: ReturnType<typeof decodePaintConversion>): PlayerProgress {
  requireRevision(current, command);
  const inventory = convertPaintCans(current.ledger.inventory, command.car, command.color, current.ledger.paintGarage, command.batches);
  if (!inventory) throw new HttpError(HTTP_STATUS.conflict, `Unlock the source paint and collect ${PAINT_CONVERSION_COST * command.batches} matching cans to convert.`);
  return { ...current, ledger: { ...current.ledger, inventory, balance: paintTotal(inventory) } };
}

/** A stale cosmetic selection must not overwrite another device's newer choice. */
export function requireRevision(current: PlayerProgress, body: unknown): void {
  if (!object(body) || typeof body.expectedRevision !== "number" || !Number.isSafeInteger(body.expectedRevision) || body.expectedRevision < 1) {
    throw new HttpError(HTTP_STATUS.badRequest, "Expected inventory revision.");
  }
  if (current.revision !== body.expectedRevision) throw new HttpError(HTTP_STATUS.conflict, "Inventory changed; refresh before retrying.");
}

export function grantVehicleSkin(current: PlayerProgress, id: VehicleSkinId): PlayerProgress {
  if (isStudioSkinId(id)) {
    return current.studioSkins?.[id] ? current : { ...current, studioSkins: { ...current.studioSkins, [id]: 'owned' } }
  }
  const { field } = VEHICLE_SKIN_SLOTS[id];
  return current[field] ? current : { ...current, [field]: 'owned' };
}

export function grantVintageSkin(current: PlayerProgress): PlayerProgress {
  return grantVehicleSkin(current, VINTAGE_SKIN_ID);
}

function setSkinState(current: PlayerProgress, id: VehicleSkinId, state: VintageSkinState): PlayerProgress {
  if (isStudioSkinId(id)) return { ...current, studioSkins: { ...current.studioSkins, [id]: state } }
  return { ...current, [VEHICLE_SKIN_SLOTS[id].field]: state }
}

function ownsSkin(current: PlayerProgress, car: CarId, id: VehicleSkinId): boolean {
  if (!matchesVehicleSkin(id, car)) return false
  return Boolean(isStudioSkinId(id) ? current.studioSkins?.[id] : current[VEHICLE_SKIN_SLOTS[id].field])
}

function equipVehicleSkin(current: PlayerProgress, body: Record<string, unknown>): PlayerProgress | undefined {
  const { car, outfitId } = body
  if (!isCarId(car)) return undefined
  const skin = isStudioSkinId(outfitId) ? outfitId : vehicleSkinSelection(outfitId)
  const stock = outfitId === `${car}:stock-vehicle`
  if (!skin && !stock) return undefined
  const equipped = equippedVehicleSkin(current, car)
  if (body.revealWeek !== undefined || (!stock && (!skin || !ownsSkin(current, car, skin) || skin !== outfitId))) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Vehicle skin is not owned for this car.')
  }
  if (equipped === outfitId) return current
  const reset = equipped ? setSkinState(current, equipped, 'owned') : current
  return stock || !skin ? reset : setSkinState(reset, skin, 'equipped')
}

export function equipOutfit(current: PlayerProgress, body: unknown): PlayerProgress {
  // Reuse the revision-checked cosmetic endpoint, but keep vehicle and racer selections independent.
  if (object(body)) {
    const selected = equipVehicleSkin(current, body)
    if (selected) return selected
  }
  if (!object(body) || !isCarId(body.car) || !canEquipOutfit(body.car, body.outfitId, current.ownedOutfits)) {
    throw new HttpError(HTTP_STATUS.badRequest, "Outfit is not owned for this car.");
  }
  requireRevealedOutfit(current, body);
  // A new avatar replaces the account's entire previous avatar selection atomically.
  const equippedOutfits = defaultOutfitSelections({ [body.car]: body.outfitId }, current.ownedOutfits);
  const frozen = current.profileAvatarId === undefined ? { ...current, profileAvatarId: selectedProfileAvatarId({ ...current, avatarRewards: earnedAndGiftedAvatars(current) }) } : current;
  const selected = CAR_IDS.every(car => (current.equippedOutfits?.[car] ?? defaultOutfit(car)) === equippedOutfits[car])
    ? frozen : { ...frozen, equippedOutfits };
  if (body.revealWeek === undefined) return selected;
  const card = current.racerCards?.find(award => award.week === body.revealWeek);
  if (!card || awardOutfit(card) !== body.outfitId) throw new HttpError(HTTP_STATUS.notFound, "Racer card unavailable.");
  return acknowledgeRacerCard(selected, { week: card.week });
}

function requireRevealedOutfit(current: PlayerProgress, body: Record<string, unknown>): void {
  if (body.revealWeek !== undefined && !current.racerCards?.some(card => card.week === body.revealWeek && awardOutfit(card) === body.outfitId)) {
    throw new HttpError(HTTP_STATUS.notFound, "Racer card unavailable.");
  }
  const matchingCards = current.racerCards?.filter(card => awardOutfit(card) === body.outfitId) ?? [];
  if (matchingCards.length && !matchingCards.some(card => card.revealed || card.week === body.revealWeek) &&
      !earnedAndGiftedAvatars(current).some(reward => reward.outfitId === body.outfitId) &&
      !current.ownedOutfits.some(id => id !== body.outfitId && canonicalOutfit(id) === body.outfitId)) {
    throw new HttpError(HTTP_STATUS.badRequest, 'Reveal the racer card before equipping.');
  }
}

/** Internal only: callers must authorize a server-selected collectible.
 * Permanent ownership is independent of seasons. Never forward an arbitrary client ID. */
export function equipProfileAvatar(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!object(body) || !(body.avatarId === null || typeof body.avatarId === 'string')) throw new HttpError(HTTP_STATUS.badRequest, 'Invalid profile avatar.');
  const available = profileAvatarOptions({ ...current, avatarRewards: earnedAndGiftedAvatars(current) });
  if (body.avatarId !== null && !available.some(option => option.id === body.avatarId)) throw new HttpError(HTTP_STATUS.badRequest, 'Profile avatar is not owned.');
  return current.profileAvatarId === body.avatarId ? current : { ...current, profileAvatarId: body.avatarId };
}

export function grantCollectibleOutfit(current: PlayerProgress, id: string): PlayerProgress {
  if (!isCollectibleOutfit(id)) throw new Error("Invalid collectible outfit ID.");
  if (current.ownedOutfits.includes(id)) return current;
  if (current.ownedOutfits.length >= MAX_COLLECTIBLE_OUTFITS) throw new HttpError(HTTP_STATUS.conflict, "Outfit storage limit reached.");
  return { ...current, ownedOutfits: [...current.ownedOutfits, id] };
}

export function grantRacerCard(current: PlayerProgress, award: RacerCardAward): PlayerProgress {
  if (current.racerCards?.some(card => card.week === award.week)) return current;
  if ((current.racerCards?.length ?? 0) >= 4096) throw new HttpError(HTTP_STATUS.conflict, "Card history limit reached.");
  return { ...grantCollectibleOutfit(current, awardOutfit(award)), racerCards: [...(current.racerCards ?? []), award] };
}

export function acknowledgeRacerCard(current: PlayerProgress, body: unknown): PlayerProgress {
  if (!object(body) || !current.racerCards?.some(card => card.week === body.week)) {
    throw new HttpError(HTTP_STATUS.notFound, "Racer card unavailable.");
  }
  if (current.racerCards.some(card => card.week === body.week && card.revealed)) return current;
  return { ...current, racerCards: current.racerCards.map(card => card.week === body.week ? { ...card, revealed: true } : card) };
}

/** Existing verified seasonal/purchase callers retain their original boundary. */
export const grantVerifiedOutfit = grantCollectibleOutfit;

/** Internal-only boundary: callers must have independently verified the activity.
 * Never register a public HTTP endpoint that forwards a client-supplied QuestEvent. */
export function recordVerifiedActivity(current: PlayerProgress, now: number, activityId: string, event: QuestEvent | FeaturedEvent, occurredAt = now): PlayerProgress {
  if (!/^[A-Za-z0-9:_-]{1,128}$/.test(activityId)) throw new Error("Invalid verified activity ID");
  const refreshed = refreshProgress(current, now);
  if (refreshed.activityIds.includes(activityId)) return refreshed;
  const ledger = advanceQuests(refreshed.ledger, now, event, occurredAt);
  if (ledger === refreshed.ledger) return refreshed;
  return { ...refreshed, ledger, activityIds: [...refreshed.activityIds, activityId] };
}

export function enrollForgePass(current: PlayerProgress, now: number, season: SeasonDefinition): PlayerProgress {
  if (playerSeasonPass(current, season.id) || !isForgeActive(now, season)) return current
  return grantForgeLevel(current, newForgeProgress(season), season, now)
}

export function advanceForgePass(current: PlayerProgress, now: number, season = winterSeason): PlayerProgress {
  const previous = playerSeasonPass(current, season.id)?.progress
  return grantForgeLevel(current, advanceForgeProgress(previous, current.ledger.daily, now, season), season, now)
}

export function advanceForgePassFromCup(current: PlayerProgress, cup: number, receivedAt: number, season = winterSeason): PlayerProgress {
  if (current.forgePass?.cups?.includes(cup) || current.seasonPasses?.some(pass => pass.progress.cups?.includes(cup))) return current
  const previous = playerSeasonPass(current, season.id)?.progress
  return grantForgeLevel(current, advanceForgeCupProgress(previous, cup, receivedAt, season), season, receivedAt)
}

export function playerSeasonPass(current: PlayerProgress, seasonId: string): SeasonPass | undefined {
  if (seasonId === FORGE_PASS.id) return current.forgePass ? { season: winterSeason, progress: current.forgePass } : undefined
  return current.seasonPasses?.find(pass => pass.season.id === seasonId)
}

export function storeSeasonProgress(current: PlayerProgress, season: SeasonDefinition, progress: ForgeProgress): PlayerProgress {
  if (season.id === FORGE_PASS.id) return { ...current, forgePass: progress }
  const passes = current.seasonPasses ?? []
  const replacement = { season, progress }
  return { ...current, seasonPasses: passes.some(pass => pass.season.id === season.id)
    ? passes.map(pass => pass.season.id === season.id ? replacement : pass) : [...passes, replacement] }
}

/** Commits every crossed milestone alongside the qualifying activity. */
function grantForgeLevel(current: PlayerProgress, pass: ForgeProgress | undefined, season = winterSeason, acquiredAt = Date.now()): PlayerProgress {
  const previous = playerSeasonPass(current, season.id)?.progress
  if (!pass || pass === previous) return current
  const saved = playerSeasonPass(current, season.id)?.season
  return applySeasonSlots(current, saved ?? season, pass, acquiredAt, { previousLevel: previous ? forgeLevel(previous) : -1 })
}

/** Upgrade the pinned lane without fabricating days, spins, or Cup participation. */
export function unlockPremium(current: PlayerProgress, season: SeasonDefinition, now: number): PlayerProgress {
  const previous = playerSeasonPass(current, season.id)
  if (!season.advanced || season.id === winterSeason.id || (previous && previous.season.revision !== season.revision))
    throw new Error('Invalid premium season.')
  if (previous?.season.advanced) return current
  const pass = previous?.progress ?? { seasonId: season.id, days: [], spins: [] }
  return applySeasonSlots(current, season, pass, now, { previousLevel: previous ? forgeLevel(pass) : -1, upgrade: true })
}

function applySeasonSlots(current: PlayerProgress, season: SeasonDefinition, pass: ForgeProgress, acquiredAt: number,
  { previousLevel, upgrade = false }: { previousLevel: number; upgrade?: boolean }): PlayerProgress {
  let next = storeSeasonProgress(current, season, pass)
  for (const { day, lane, reward } of seasonSlots(season)) {
    const catchUp = upgrade && day > 0 && lane === 'founder'
    if ((!catchUp && day <= previousLevel) || day > forgeLevel(pass)) continue
    if (!reward) continue
    if (reward.kind === 'card') next = grantCollectibleOutfit(next, winterCardOutfit(reward.car, reward.rarity))
    if (reward.kind === 'sleigh') next = grantVehicleSkin(next, SLEIGH_SKIN_ID)
    if (reward.kind === 'background') next = awardSeasonBackground(next, backgroundDefinitionForReward(season.id, reward), acquiredAt)
  }
  return next
}

/** Internal only. The caller must provide an authorized isolated rehearsal snapshot. */
export function enrollRehearsalPass(current: PlayerProgress): PlayerProgress {
  if (current.forgePass) {
    if (!current.forgePass.rehearsal) throw new Error('Expected isolated rehearsal progress.')
    return current
  }
  return grantForgeLevel(current, { seasonId: FORGE_PASS.id, days: [], spins: [],
    rehearsal: { dailyDays: [], adminLevels: 0 } })
}

/** Administrative evidence is bounded and never creates quest or Cup records. */
export function advanceRehearsalLevel(current: PlayerProgress): PlayerProgress {
  const enrolled = enrollRehearsalPass(current)
  const pass = enrolled.forgePass
  if (!pass?.rehearsal) throw new Error('Missing rehearsal progress.')
  if (forgeLevel(pass) >= FORGE_PASS.levels) return enrolled
  return grantForgeLevel(enrolled, { ...pass, rehearsal: { ...pass.rehearsal, adminLevels: pass.rehearsal.adminLevels + 1 } })
}

/** Credit a real completed UTC day before launch, at most once per day. */
export function advanceRehearsalDaily(current: PlayerProgress, now: number): PlayerProgress {
  const day = periodIds(now).daily
  const daily = current.ledger.daily
  if (!Number.isSafeInteger(now) || now < 0 || now >= FORGE_PASS.startsAt || daily.id !== day ||
      completedQuests(daily, 'daily') < FORGE_DAILY_QUESTS) return current
  const enrolled = enrollRehearsalPass(current)
  const pass = enrolled.forgePass
  if (!pass?.rehearsal) throw new Error('Missing rehearsal progress.')
  if (forgeLevel(pass) >= FORGE_PASS.levels || pass.rehearsal.dailyDays.includes(day)) return enrolled
  return grantForgeLevel(enrolled, { ...pass, rehearsal: { ...pass.rehearsal, dailyDays: [...pass.rehearsal.dailyDays, day] } })
}

/** Internal only. Caller must independently verify the real Cup completion proof. */
export function advanceRehearsalCup(current: PlayerProgress, cup: number): PlayerProgress {
  if (!SEASON_CHAMPIONSHIP.weeks.some(week => week === cup)) return current
  const enrolled = enrollRehearsalPass(current)
  const pass = enrolled.forgePass
  if (!pass?.rehearsal) throw new Error('Missing rehearsal progress.')
  if (forgeLevel(pass) >= FORGE_PASS.levels || pass.cups?.includes(cup)) return enrolled
  return grantForgeLevel(enrolled, { ...pass, cups: [...(pass.cups ?? []), cup] })
}

export function acceptCommunityPolicy(current: PlayerProgress, version: unknown, now: number): PlayerProgress {
  if (version !== COMMUNITY_POLICY_VERSION) throw new HttpError(HTTP_STATUS.conflict, 'Accept the current community rules in the latest version of the game.');
  if (current.communityPolicyAcceptance?.version === version) return current;
  return { ...current, communityPolicyAcceptance: { version, acceptedAt: now } };
}

function publicBackgroundSelection(current: PlayerProgress, supportsBackgrounds: boolean) {
  if (!supportsBackgrounds) return {}
  return {
    ...(current.backgroundAwards ? { backgroundAwards: current.backgroundAwards } : {}),
    ...(current.selectedBackgroundId !== undefined ? { selectedBackgroundId: current.selectedBackgroundId } : {}),
  }
}

export function publicProgress(current: PlayerProgress, featuredPaintCar?: CarId, supportsBackgrounds = false, expandedShop = true) {
  const seasonPasses = current.seasonPasses?.filter(pass => supportsBackgrounds || legacyCompatibleSeason(pass.season))
  const avatarRewards = earnedAndGiftedAvatars(current).filter(reward => canonicalOutfit(reward.outfitId) === reward.outfitId && !isRetiredParticipationOutfit(reward.outfitId));
  return { ledger: current.ledger, shop: compatibleShopWallet(current.shop ?? emptyShopWallet(), expandedShop), ...(featuredPaintCar ? { featuredPaintCar } : {}), ownedOutfits: canonicalOwnedOutfits(current.ownedOutfits),
    equippedOutfits: defaultOutfitSelections(current.equippedOutfits, current.ownedOutfits), revision: current.revision,
    ...(current.profileAvatarId === undefined ? {} : { profileAvatarId: current.profileAvatarId }),
    // Earlier APKs reject the entire inventory on a new UTC date or Cup-earned spin.
    ...(current.forgePass ? { forgePassV2: current.forgePass } : {}),
    ...(seasonPasses?.length ? { seasonPasses } : {}),
    ...publicBackgroundSelection(current, supportsBackgrounds),
    ...(current.studioSkins ? { studioSkins: current.studioSkins } : {}),
    ...(current.vintageSkin === undefined ? {} : { vintageSkin: current.vintageSkin }),
    ...(current.monsterTruckSkin === undefined ? {} : { monsterTruckSkin: current.monsterTruckSkin }),
    ...(current.sleighSkin === undefined ? {} : { sleighSkin: current.sleighSkin }),
    driverProgress: publicDriverProgress(current.driverProgress ?? emptyDriverProgress()),
    legacyImported: current.legacyImported, ...(current.racerCards ? { racerCards: current.racerCards } : {}),
    ...(avatarRewards.length ? { avatarRewards } : {}) };
}

/** Gifted cosmetics have no fabricated seasonal completion or Cup placement. */
function earnedAndGiftedAvatars(current: PlayerProgress): AvatarReward[] {
  const rewards = new Map((current.giftedAvatarRewards ?? []).map(reward => [reward.outfitId, reward]))
  // Older clients need ordinary avatar metadata to accept a selected seasonal portrait.
  for (const id of current.ownedOutfits) {
    const card = winterCard(id)
    if (card) rewards.set(id, card)
  }
  for (const event of current.seasonalProgress ?? []) {
    const id = event.rewardOutfitId
    if (!event.completed || !id || !current.ownedOutfits.includes(id) || isRetiredParticipationOutfit(id)) continue
    rewards.set(id, event.avatarReward ?? { outfitId: id, label: id.split(':')[1] ?? id, rarity: 'Common' })
  }
  return [...rewards.values()]
}

