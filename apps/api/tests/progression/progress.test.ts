import { PODIUM_CUP_START, weeklyCup } from '../../../../src/domain/race/cupLeaderboard.js';
import { awardOutfit, type RacerCardAward } from '../../../../src/domain/progression/racerCards.js';
import { describe, expect, it } from "vitest";
import { createPaintInventory } from "../../../../src/domain/progression/carPaint.js";
import { grantVehicleSkin, grantVintageSkin, createProgress, grantRacerCard, acknowledgeRacerCard, claimReward, equipPaint, equipOutfit, equipProfileAvatar, grantVerifiedOutfit, publicProgress, requireRevision, recordVerifiedActivity, refreshProgress } from "../../src/progression/progress.js";

const now = Date.UTC(2026, 10, 29, 12);
describe("Track Forge cloud progression", () => {
  it("preserves all sixteen legacy balances and grandfathered paints, but not unverified quests", () => {
    const inventory = { ...createPaintInventory(10), violet: 42 };
    const player = createProgress("player", now, { version: 3, inventory, balance: 192,
      paintGarage: { red: { owned: ["violet"], equipped: "violet" } },
      daily: { counts: { win: 100 } }, ownedOutfits: ["fake"] });
    expect(player.ledger.inventory).toEqual(inventory);
    expect(player.ledger.paintGarage?.red?.owned).toEqual(["violet"]);
    expect(player.ledger.daily.counts.win).toBe(0);
    expect(player.ownedOutfits).toEqual([]);
    expect(player.legacyImported).toBe(true);
  });
  it("rejects malformed balances and unowned equipped paints", () => {
    expect(() => createProgress("player", now, { version: 3, inventory: createPaintInventory(1), balance: 17 })).toThrow();
    expect(() => createProgress("player", now, { version: 3, inventory: createPaintInventory(), balance: 0,
      paintGarage: { blue: { owned: [], equipped: "violet" } } })).toThrow();
  });
  it("only grants a completed reward once and preserves inventory across rollover", () => {
    const initial = createProgress("player", now);
    const claim = { period: "daily", periodId: initial.ledger.daily.id, reward: "win" };
    expect(claimReward(initial, now, claim).ledger.balance).toBe(0);
    const win = { kind: "race", activities: ["finish", "win"] } as const;
    const recorded = recordVerifiedActivity(initial, now, "race-1", win);
    expect(recordVerifiedActivity(recorded, now, "race-1", win)).toBe(recorded);
    const awarded = claimReward(recorded, now, claim);
    expect(awarded.ledger.balance).toBe(10);
    expect(claimReward(awarded, now, claim)).toBe(awarded);
    const next = refreshProgress(awarded, now + 86400000);
    expect(next.ledger.balance).toBe(10);
    expect(claimReward(next, now + 86400000, claim)).toBe(next);
  });
  it("charges matching cans once, and preserves permanent ownership", () => {
    const player = createProgress("player", now, { version: 3, inventory: createPaintInventory(100), balance: 1600 });
    const purchased = equipPaint(player, { car: "blue", choice: "violet" });
    expect(purchased.ledger.inventory.violet).toBe(70);
    const factory = equipPaint(purchased, { car: "blue", choice: "factory" });
    const reequipped = equipPaint(factory, { car: "blue", choice: "violet" });
    expect(reequipped.ledger.balance).toBe(1570);
    expect(reequipped.ledger.paintGarage?.blue?.owned).toEqual(["violet"]);
  });
});

it("provides free default avatars without storing or charging for them", () => {
  const player = createProgress("player", now);
  expect(publicProgress(player).equippedOutfits).toEqual({ blue: "blue:default", red: "red:default", green: "green:default", yellow: "yellow:default" });
  expect(equipOutfit(player, { car: "blue", outfitId: "blue:default" }).profileAvatarId).toBeNull();
  expect(player.ownedOutfits).toEqual([]);
  expect(() => equipOutfit(player, { car: "blue", outfitId: "red:default" })).toThrow();
  expect(() => equipOutfit(player, { car: "blue", outfitId: "blue:season-one" })).toThrow();
});

it("retains verified collectible grants and selections permanently through rollover", () => {
  const initial = createProgress("player", now);
  const granted = grantVerifiedOutfit(initial, "blue:season-one");
  expect(grantVerifiedOutfit(granted, "blue:season-one")).toBe(granted);
  expect(() => grantVerifiedOutfit(granted, "blue:default")).toThrow();
  const equipped = equipOutfit(granted, { car: "blue", outfitId: "blue:season-one" });
  expect(() => equipOutfit(equipped, { car: "red", outfitId: "blue:season-one" })).toThrow();
  const next = refreshProgress(equipped, now + 14 * 86400000);
  expect(publicProgress(next).equippedOutfits.blue).toBe("blue:season-one");
  expect(equipOutfit(next, { car: "blue", outfitId: "blue:default" }).ownedOutfits).toEqual(["blue:season-one"]);
});

it("rejects stale or missing cosmetic revisions", () => {
  const current = { ...createProgress("player", now), revision: 3 };
  expect(() => requireRevision(current, { expectedRevision: 2 })).toThrow("refresh");
  expect(() => requireRevision(current, {})).toThrow("revision");
  expect(() => requireRevision(current, { expectedRevision: 3 })).not.toThrow();
});

it("keeps each Cup result, deduplicates settlement and saves reveal with equip", () => {
  const week = PODIUM_CUP_START;
  const award: RacerCardAward = { week, car: weeklyCup(week).car, rank: 3, entrants: 100, revealed: false };
  const id = awardOutfit(award);
  const first = grantRacerCard(createProgress("player", now), award);
  expect(grantRacerCard(first, { ...award, rank: 1 })).toBe(first);
  expect(() => equipOutfit(first, { car: award.car, outfitId: id, revealWeek: week + 7 })).toThrow("Racer card unavailable");
  const equipped = equipOutfit(first, { car: award.car, outfitId: id, revealWeek: week });
  expect(publicProgress(equipped)).toMatchObject({ equippedOutfits: { [award.car]: id }, racerCards: [{ ...award, revealed: true }] });
  expect(acknowledgeRacerCard(equipped, { week })).toBe(equipped);
  const later = grantRacerCard(equipped, { ...award, week: week + 28, rank: 1 });
  expect(publicProgress(later).racerCards?.map(card => card.rank)).toEqual([3, 1]);
  expect(later.ownedOutfits).toEqual([id]);
});


it('keeps permanent Vintage ownership separate from racer outfits and paint', () => {
  const initial = createProgress('player', now)
  const equip = { car: 'yellow', outfitId: 'yellow:vintage' }
  expect(() => equipOutfit(initial, equip)).toThrow('not owned')
  const owned = grantVintageSkin(initial)
  expect(grantVintageSkin(owned)).toBe(owned)
  expect(() => equipOutfit(owned, { ...equip, car: 'blue' })).toThrow('not owned')
  const equipped = equipOutfit(owned, equip)
  expect(publicProgress(equipped).vintageSkin).toBe('equipped')
  expect(equipped.ledger).toBe(initial.ledger)
  expect(equipped.ownedOutfits).toBe(initial.ownedOutfits)
  expect(grantVintageSkin(equipped)).toBe(equipped)
  expect(equipOutfit(equipped, { car: 'yellow', outfitId: 'yellow:stock-vehicle' }).vintageSkin).toBe('owned')
})

it('replaces the previous avatar across cars and clears it globally without losing ownership or skins', () => {
  const owned = grantVerifiedOutfit(grantVerifiedOutfit(createProgress('player', now), 'blue:podium-racer'), 'red:podium-racer')
  const vintage = equipOutfit(grantVintageSkin(owned), { car: 'yellow', outfitId: 'yellow:vintage' })
  const blue = equipOutfit(vintage, { car: 'blue', outfitId: 'blue:podium-racer' })
  const red = equipOutfit(blue, { car: 'red', outfitId: 'red:podium-racer' })
  expect(publicProgress(red).equippedOutfits).toEqual({ blue: 'blue:default', red: 'red:s1-legendary', green: 'green:default', yellow: 'yellow:default' })
  expect(red.ownedOutfits).toEqual(owned.ownedOutfits)
  expect(red.vintageSkin).toBe('equipped')
  expect(equipOutfit(red, { car: 'red', outfitId: 'red:podium-racer' })).toBe(red)
  const cleared = equipOutfit(red, { car: 'green', outfitId: 'green:default' })
  expect(publicProgress(cleared).equippedOutfits).toEqual(publicProgress(createProgress('player', now)).equippedOutfits)
  expect(cleared.ownedOutfits).toEqual(owned.ownedOutfits)
  const legacy = { ...red, equippedOutfits: { blue: 'blue:podium-racer', red: 'red:podium-racer' } }
  expect(publicProgress(legacy).equippedOutfits.red).toBe('red:default')
  expect(equipOutfit(legacy, { car: 'blue', outfitId: 'blue:podium-racer' }).equippedOutfits?.red).toBe('red:default')
})

it('consolidates old podium ownership into Legendary without inventing card history or losing equipment', () => {
  const old = { ...createProgress('player', now), ownedOutfits: ['green:podium-racer', 'green:s1-legendary', 'blue:podium-racer'],
    equippedOutfits: { green: 'green:podium-racer' } }
  const result = publicProgress(old)
  expect(result.ownedOutfits).toEqual(['green:s1-legendary', 'blue:s1-legendary'])
  expect(result.equippedOutfits.green).toBe('green:s1-legendary')
  expect(result.racerCards).toBeUndefined()
  expect(equipOutfit(old, { car: 'blue', outfitId: 'blue:s1-legendary' }).equippedOutfits?.blue).toBe('blue:s1-legendary')
  expect(() => equipOutfit(old, { car: 'red', outfitId: 'red:s1-legendary' })).toThrow('not owned')
})

it('grants the Monster Truck once, independently of Vintage, and requires ownership to equip', () => {
  const initial = createProgress('truck-owner', now)
  const equip = { car: 'green', outfitId: 'green:monster-truck' }
  expect(() => equipOutfit(initial, equip)).toThrow()
  const owned = grantVehicleSkin(grantVintageSkin(initial), 'green:monster-truck')
  expect(owned.monsterTruckSkin).toBe('owned')
  expect(grantVehicleSkin(owned, 'green:monster-truck')).toBe(owned)
  expect(() => equipOutfit(owned, { ...equip, car: 'yellow' })).toThrow()
  const equipped = equipOutfit(owned, equip)
  expect(publicProgress(equipped).monsterTruckSkin).toBe('equipped')
  expect(equipped.vintageSkin).toBe('owned')
  expect(grantVehicleSkin(equipped, 'green:monster-truck')).toBe(equipped)
  expect(equipOutfit(equipped, { car: 'green', outfitId: 'green:stock-vehicle' }).monsterTruckSkin).toBe('owned')
})


it("keeps the profile independent of home selection and validates ownership", () => {
  const player = { ...createProgress("player", now), ownedOutfits: ["blue:s1-legendary"], equippedOutfits: { blue: "blue:s1-legendary" } };
  const changed = equipOutfit(player, { car: "blue", outfitId: "blue:default" });
  expect(changed.profileAvatarId).toBe("blue:s1-legendary");
  expect(equipProfileAvatar(changed, { avatarId: null }).profileAvatarId).toBeNull();
  expect(equipProfileAvatar(changed, { avatarId: "starter:rebel" }).profileAvatarId).toBe("starter:rebel");
  expect(() => equipProfileAvatar(changed, { avatarId: "red:s1-legendary" })).toThrow();
  expect(() => equipProfileAvatar(changed, {})).toThrow();
});

it('requires a custom racer card reveal before equipping its stable outfit', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'portrait', revision: 'b'.repeat(64) } }
  const card = { week: 100, car: 'red' as const, rank: 1, entrants: 10, revealed: false, racerReward }
  const player = grantRacerCard(createProgress('player', Date.now()), card)
  expect(player.ownedOutfits).toContain('blue:racer-nova-l')
  expect(() => equipProfileAvatar(player, { avatarId: 'racer:nova' })).toThrow()
  expect(() => equipOutfit(player, { car: 'blue', outfitId: 'blue:racer-nova-l' })).toThrow()
  const revealed = acknowledgeRacerCard(player, { week: 100 })
  expect(equipProfileAvatar(revealed, { avatarId: 'racer:nova' }).profileAvatarId).toBe('racer:nova')
})

it('only permits equipping an earned, revealed tier avatar variant', () => {
  const racerReward = { id: 'nova', revision: 'a'.repeat(64), label: 'Nova', avatar: { id: 'base', revision: 'b'.repeat(64) }, avatarVariants: { Rare: { id: 'rare', revision: 'c'.repeat(64) } } }
  const card = { week: 100, car: 'red' as const, rank: 4, entrants: 16, revealed: false, racerReward }
  const player = grantRacerCard(createProgress('player', Date.now()), card)
  expect(() => equipProfileAvatar(player, { avatarId: 'racer:nova:rare' })).toThrow()
  const revealed = acknowledgeRacerCard(player, { week: 100 })
  expect(equipProfileAvatar(revealed, { avatarId: 'racer:nova:rare' }).profileAvatarId).toBe('racer:nova:rare')
  expect(() => equipProfileAvatar(revealed, { avatarId: 'racer:nova' })).toThrow()
})

it('grants a Studio revision once and switches skins for just one car', () => {
  const id = `studio:green:trail@${'a'.repeat(64)}` as const
  const other = `studio:red:firebird@${'b'.repeat(64)}` as const
  const initial = createProgress('owner', now)
  const select = { car: 'green', outfitId: id }
  expect(() => equipOutfit(initial, select)).toThrow('not owned')
  const truck = equipOutfit(grantVehicleSkin(initial, 'green:monster-truck'), { car: 'green', outfitId: 'green:monster-truck' })
  const owned = grantVehicleSkin(grantVehicleSkin(truck, id), other)
  expect(() => equipOutfit(owned, { ...select, car: 'blue' })).toThrow('not owned')
  expect(() => equipOutfit(owned, { ...select, revealWeek: 1 })).toThrow('not owned')
  const green = equipOutfit(owned, select)
  expect(green.monsterTruckSkin).toBe('owned')
  expect(grantVehicleSkin(green, id)).toBe(green)
  const both = equipOutfit(green, { car: 'red', outfitId: other })
  expect(publicProgress(both).studioSkins).toEqual({ [id]: 'equipped', [other]: 'equipped' })
  const bundled = equipOutfit(both, { car: 'green', outfitId: 'green:monster-truck' })
  expect(bundled.monsterTruckSkin).toBe('equipped')
  expect(bundled.studioSkins).toEqual({ [id]: 'owned', [other]: 'equipped' })
  const stock = equipOutfit(bundled, { car: 'red', outfitId: 'red:stock-vehicle' })
  expect(stock.studioSkins?.[other]).toBe('owned')
})
