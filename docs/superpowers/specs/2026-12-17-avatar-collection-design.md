# Independent profile avatars and racer collections

**Goal:** Personalize the player's identity without making a collectible home decoration control that identity.

## Approved experience
- Sixteen always-available Common starter portraits (eight male, eight female), individual manga racing personalities.
- Choose a portrait alongside the initial name; the initial-letter fallback remains an optional choice.
- Profile opens the avatar selector and a dedicated Collection screen. The Collection uses existing earned cards, gifting, reveal and full-body home artwork/placement. No free starter cards or new grants. Cards are Cup collectibles, not car cosmetics. The Garage links to the same all-card Collection rather than filtering by the currently selected vehicle.
- The selected profile portrait appears in friends, challenges, leaderboards and profile. Rarity uses the shared neutral/silver, blue, purple and gold circular ring (Common, Rare, Super Rare, Legendary).
- Choosing a home racer or a profile portrait never changes the other; new rewards grant an option without auto-equipping; unrevealed seasonal prizes stay hidden.

## Approach and compatibility
Use the same authoritative collectible ownership and existing equippedOutfits for home artwork, but add an independent profileAvatarId (starter ID, owned collectible ID, or null). Undefined on old progress resolves legacy equipped artwork; freeze the resolved legacy selection before a home selection change. No inventory duplication or feature flag. Persist signed-out starter choice locally; import it only into an account without an existing choice or legacy equipped avatar. Account mutations are revision-checked and owned rewards validated on the server. Old portrait wire values remain valid; missing or invalid artwork falls back to initials.

Use existing LiquidGlass UI primitives and shared artwork/reveal paths. No extra per-portrait lens or idle animation. Existing home coordinates/scale/hide state, card history, earning, gifting, paint and vehicle skins remain unchanged.

## Future collectible identities
The existing car-coded outfit IDs are preserved as a compatibility representation of the released artwork only. Their color similarity to vehicles does not define a collectible-to-vehicle relationship. When the new avatar-based card artwork is introduced, a stable collectible definition should reference its persona/portrait, full card artwork, rarity and Cup release independently of the race car; existing awards and ownership should map to those definitions without losing provenance. This release does not introduce the future card definitions or migrate existing reward IDs.
