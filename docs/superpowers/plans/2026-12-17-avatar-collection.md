# Independent Avatar and Collection Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox syntax for tracking.

**Goal:** Deliver independently selected profile avatars and collectible home decorations.
**Architecture:** Add one independent profile ID; keep ownership and home display selection in the existing progression records. Reuse shared portrait and card components; migrate lazily without changing owned data.
**Tech Stack:** Strict TypeScript, existing HTML/CSS UI and LiquidGlass adapter, Azure Functions, component/unit tests.
**Spec:** docs/superpowers/specs/2026-12-17-avatar-collection-design.md

## Global constraints
No feature flag. Server validates all earned choices; starter catalog is public. Preserve legacy ownership/home placement, conceal unrevealed rewards, no duplicated grants. Mobile-first; no per-portrait optical layers. Max cyclomatic complexity 20.

## Review focus
Legacy multi-equipped saves and explicit null; offline onboarding and account connect; unowned/malformed IDs; account changes during asynchronous selections; refresh during card reveal.

## Independent implementation slices
- [ ] Starter artwork: extract 16 alpha WebPs, validate each, catalog mapping.
- [ ] Domain and API: profileAvatars, revision-checked mutation, legacy-safe persistence, public friends and Cup projection, wire decode, ownership tests.
- [ ] UI: shared portrait fallback and rarity rings; starter and owned picker, onboarding and profile entry; component tests.
- [ ] Collection: independent screen, existing viewer/reveal/history, display at home, refresh protection.
- [ ] Integrate state transitions and preferences: account/local selection, initial-name choice, back navigation and Cup/Inbox routes; ownership and migration tests.
- [ ] Run standards, focused component and API tests, full fast suite if practical, mobile review, push all slices, PR.
