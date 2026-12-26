# Wheeligans pre-generated dialogue bank

## Runtime contract

The bank is an authored JSON array bundled with the game, not a model or remote service. A line contains a stable ID, canonical Content Studio racer identity, player intention, state bucket, exact story/topic tags, required slot names and one sentence. See `src/domain/dialogue/dialogueBank.schema.json` and `src/domain/dialogue/dialogueBank.json`. The first 40 entries are a review pilot: ten each for Blue, Red, Green and Yellow. They cover each of the four intentions and the Cup win, ghost loss and neutral buckets, not every combination.

The existing story catalog supplies the greeting, the four player choices and the reaction if no compatible bank line is available. Existing registered story IDs, 50-choice sync records, callbacks and progress rules are unchanged. A fact is captured from the shared bounded account memory when a conversation opens. No dialogue bank ID, text, extra player fact or model payload is uploaded. The typed fact and selected car label are used directly; Markdown is not reparsed.

### JSON example

```json
{
  "id": "blue-ghost-loss-pessimistic-001",
  "racerId": "9a1b852de11ff7f2901de16609d7c005",
  "intention": "pessimistic",
  "stateBucket": "ghost_loss",
  "slotsRequired": ["course"],
  "tags": ["story:player-race-lost-ghost", "topic:brake-marker"],
  "text": "At {course}, move one braking marker a little earlier next run."
}
```

Use the pinned identities in `src/domain/dialogue/identity.ts`. Tags must include exactly one known `story:<storyId>` and one or more `topic:<slug>` tags. The story tag binds a line to the exact player choice for that intention, rather than blindly matching a tone. Topic tags identify the central object, joke or technique. Reuse topic slugs consistently when the premise is the same.

| State bucket | Verified condition | Compatible story |
| --- | --- | --- |
| weekly_cup_win | Latest settled Cup rank is 1 | player-cup-first |
| weekly_cup_loss | Settled rank is greater than 3 | player-cup-place |
| ghost_loss | Recorded ghost outcome is lost | player-race-lost-ghost |
| ghost_win | Recorded ghost outcome is won | player-race-won-ghost |
| neutral_banter | Nonpersonalized current story | Exact registered nonpersonalized story ID |

Second/third place, ordinary race finish, water, abandoned runs, Career milestones, recalled exchanges and published custom voices still use the existing authored catalog. Never label a podium finish as a missed podium and never mistake an ordinary race finish for a ghost win. The selector only uses a personal fact if the dialogue opening corresponds to it.

| Slot | Source |
| --- | --- |
| `{course}` | Resolved, sanitized course name from the focused result |
| `{car}` | Known selected car label from current game state |
| `{rank}`, `{entrants}` | Valid positive settled Cup rank and field size |
| `{time}` | Positive finite recorded race time, displayed with two decimals and its unit |

### Selector and cooldown algorithm

1. Canonicalize racer ID so outfits share the same voice bank. Match the exact story, intention and verified bucket. Reject incompatible voice or callback.
2. Reject lines with unknown or missing required slots; substitute the structured slot values. Template length must be 40–85 characters; rendered text must be 40–90. Reject invalid dynamic values and oversize renderings; do not truncate a line or invent facts.
3. Reject exact IDs among the most recent 50 displayed bank entries for this player in the current launch. Reject a shared topic among the last three and any shared four-word sequence with the last eight. Choose among eligible lines using the existing draw function.
4. If the eligible list is empty, use the original authored reaction to the selected choice. Do not weaken matching or cooldown to force a bank line.
5. Display the animated ellipsis for 650 ms, then reveal the selected authored sentence. Record exactly one completed choice only after the reveal; cancelling, switching account or leaving Home before reveal records nothing.

Current Home policy allows one completed exchange per registered player per launch. Recent bank lines are ephemeral, account-isolated, and they protect an expanded session policy without changing the saved-player contract. Existing synced story-choice history avoids repeating scenarios on later launches; it does not store individual variant IDs. A small pilot or exhausted pool cannot promise indefinite global uniqueness. Studio previews use the same selection logic and no actual player data.

## Quotas for the full bank (future content)

| Cast | Count | Lines per racer | Allocation | Total |
| --- | ---: | ---: | --- | ---: |
| Main (Blue, Red, Green, Yellow) | 4 | 1,000 | 50 per state × intention cell; 250 per intention | 4,000 |
| Starter racers | 16 | 250 | 50 per state: 13/13/12/12 by intention, rotate extras | 4,000 |
| **Full bank** | **20** | — | 20 cells per racer | **8,000** |

Rotate the two extra starter lines per state, giving 62 or 63 per intention. Distribute neutral quotas over the actual registered racing and garage stories (not 50 copies of the signature story). Split each remaining quota into batches of 10–25 new lines. Maintain a manifest of accepted IDs, state/intention counts, story coverage and punchline/technique topics. Do not regenerate accepted IDs unless the line is intentionally replaced. The 40-line pilot is part of the target count.

## Production workflow (offline, never on a player's device)

### Pass 1 — Prepare the brief

For each batch, export one racer, their canonical ID and direct voice traits, the exact current story opening, the exact player choice for the intended tone, state conditions, available safe slots and existing approved lines for that racer/intention. Include the existing topic tags and punchline structures to avoid. Keep stat slots as literal placeholders, not fixture values. Fix a non-overlapping ID range in advance. Cooked dialogue lives in the JSON asset, not in the prompt, server or per-player database.

Examples of voice anchors:

- Blue: dry precision, breathing and counted corner rhythm; observational humor.
- Red: scuffed coin, fair rematches, brake markers, competitive but never abusive.
- Green: tire-mark nicknames, camera, hairpin dare, visual absurdity without contempt.
- Yellow: pit badges, welcoming new drivers, maps, stickers, marshals and useful encouragement.

For starters, derive the voice anchor from their existing signature story and character bio in the catalog; distinguish each of the 16 voices rather than sharing a generic racing assistant.

### Pass 2 — Generator prompt (copy/reuse)

> You are writing original one-line NPC reactions for Wheeligans. Return only a valid JSON array. Use the supplied canonical racerId, storyId, stateBucket, intention, player choice, immutable ID range, allowed slots and topic manifest. Write exactly BATCH_COUNT creative alternatives, each a natural 40–85-character sentence ending in a period, exclamation mark or question mark. Every sentence responds to the actual selected choice and contains a specific racing technique, object or character quirk. Optimistic: playful challenge. Angry: practical, concrete de-escalation tip. Pessimistic: one small actionable step. Sarcastic: extend the player's joke with a fresh twist. Use ONLY declared literal slots for game facts; do not invent results, numbers, locations or previous events. Do not repeat the player or greeting. Forbidden: apologies, assistant/meta phrasing, generic encouragement, slurs, filler, repeated punchline structures, or claims about a Cup/ghost result incompatible with the bucket. Include exactly one story tag and at least one canonical topic tag. Use the JSON schema. Avoid every motif and four-word phrase in the supplied accepted lines. Make each line fit the individual voice and the current player choice. No explanations outside the JSON.
>
> INPUTS: RACER_PROFILE, STORY_AND_SELECTED_CHOICE, STATE_AND_INTENTION, ALLOWED_SLOTS, ID_RANGE, ACCEPTED_LINES_AND_TOPICS, BATCH_COUNT.

### Pass 3 — Independent critic prompt (copy/reuse)

> You are the strict narrative editor for Wheeligans. Judge each candidate independently against the exact racer, story opening, selected choice, intention, state, slots and approved bank. Report JSON records with id, verdict (accept/reject/rewrite), reason codes (length, grammar, missing_slots, false_fact, cliche, mismatch, wrong_voice, generic, near_duplicate, repeated_punchline, offensive), and a short concrete note. Compare against all accepted lines in this racer/intention bucket and the current batch, not just adjacent rows. Flag paraphrases that reuse the same action, metaphor, gag structure or final twist even if vocabulary varies. Require an actual new racing detail or distinct quirk. Simulate at least one short course name and one long name and alternative rank/time values; flag lines that cannot render within 90 characters. For a Cup win/loss or ghost win/loss, invert the outcome and check that selection would exclude that line. Reject anything that misrepresents known facts or fails the selected-choice context. No speculative claims. Rewrite rejected items in a subsequent generator pass, using their rejection reasons; do not silently rewrite accepted IDs.

### Pass 4 — Deterministic checks and dedupe

- Parse candidate JSON against the schema, then run the project's bank validation and selection tests: `npm exec vitest run tests/domain/dialogueBank.test.ts`.
- Run `node qa/dialogue-bank/audit.mjs` (or supply a candidate JSON path) to report quotas, normalized duplicates and four-word review candidates. Its exit code fails duplicate IDs/text; four-word overlaps are flagged for human review. Before adding rows, check stable ID uniqueness and exact normalized text globally. Compare normalized token four-grams within racer/intention against the accepted bank. Strip punctuation, normalize apostrophes and replace slots with a common marker for this offline review. Flag repeated jokes/concepts even when there is no exact n-gram overlap. Reject a repeat unless the human critic confirms a genuinely different use of a shared racing term.
- Verify a line's exact story tag is known and required slots exactly equal placeholders. Mock all five state buckets, missing/rank-out-of-range facts, long/suspicious names, recent-ID/topic/phrase conflicts and alternate outfits. Check all accepted rows are reachable under their intended context.
- Sample and read the alternatives aloud, including four tone variants for the same choice. Review comedic timing, specificity, age-appropriate language, gameplay advice and personality. Keep the strongest lines; regenerate only missing quota cells.
- Run affected unit/component tests, typecheck, lint, production build and visual review on portrait and landscape. Publish the bundled asset via the normal PR, without adding a model-provider connection or runtime inference dependency.

## Pilot release limits

The pilot covers 40 lines, not 8,000. Starters and uncovered situations still have their existing authored lines and correctly grounded greetings. Bank variants are not persisted across app restarts; the 50-choice story sync remains as it was. The cancelled 360M benchmark is not a completed comparison and is not a release dependency.
