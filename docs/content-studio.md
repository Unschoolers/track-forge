# Content Studio MVP

## Scope and invariants

Owner-only Content Studio in Race Control authoring vehicle skins, avatars, racer cards, reactions and toppers. No integrated AI service, new vehicle archetypes, physics changes, collision changes, AI tuning, or feature flags. A skin inherits the existing base car's physics, identity and performance; all four stock-car default light anchors and rendering behavior remain unchanged. Existing `yellow:vintage` and `green:monster-truck` are imported by reference to the authoritative bundled source, retaining IDs, ownership, release policy, scale and assets. No grants are issued by authoring or preview actions.

Normal mode uses existing presets and inherited defaults; Advanced mode exposes visual-only local anchor overrides (+X forward; day/night, rotation and braking), sprite frame/fps options where supported. Preview actual shared game components/artwork and rendering, not a mock. The real race preview must be isolated from scores, ghosts, progress and rewards. Where an existing Canvas flyover is used instead of a complete Phaser race, label it accurately and retain the owner-only practice test-drive path. Cards/avatars reuse the production reveal, portrait and rarity styling. Touch-first, LiquidGlass adapter, no live-canvas optical sampling.

## Content and publication boundary

Use a versioned, size-bounded typed content package; validate raw input, actual decoded raster headers, identifiers, metadata and visual coordinates at both client and server. Owners can import PNG/WebP, preview, save a private content revision, and explicitly publish that exact revision. Immutable content revisions support retries and retain previous revisions; catalog data lives in a distinct owner-only partition and cannot mutate player inventory. Published studio revisions are not proof that a reward was earned or released. Existing seasonal and gift registries remain authoritative, and existing unreleased cosmetics remain hidden.

Player-facing activation of brand-new content IDs requires a compatible runtime loader and exhaustive typed grant/equip/reveal adapters. Never treat an arbitrary uploaded ID as a valid reward, disclose unpublished assets or silently replace existing bundled assets. Until those adapters and compatible client are verified, publication is **catalog-only**, not a player release. Do not create a feature flag or an incomplete grant route. First complete owner-only workflows, preservation and actual preview; extend the runtime in a separately verified vertical slice after that foundation.

## Release/rollback

Deploy compatible API before the admin Pages site. No account schema change or existing ownership migration. Retain prior revisions; rollback UI/API without deleting content or affecting rewards. Verify 320px portrait and short landscape, upload rejection, owner/session denial, exact revision and retries, original car fixtures, existing skins' garage/day/night render, card rarity, and no progression writes. Physical Android preview validation remains an explicit release acceptance item.
