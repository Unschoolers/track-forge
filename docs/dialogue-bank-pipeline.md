# Wheeligans pre-generated dialogue bank

## Runtime contract

The bank is an authored JSON array bundled with the game, not a model or remote service. A line contains a stable ID, canonical Content Studio racer identity, player intention, state bucket, exact story/topic tags, required slot names and one sentence. See `src/domain/dialogue/dialogueBank.schema.json` and `src/domain/dialogue/dialogueBank.json`. The original 40 pilot entries (ten each for Blue, Red, Green and Yellow) are retained. The expanded bank contains 50 personality-specific lines for every canonical driver, with all four intentions represented in each of the five buckets.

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
5. Display the animated ellipsis for 650 ms, save exactly one completed choice locally, then reveal the selected authored sentence. If the local save fails, return to the choices with a retry message. Cloud synchronization is asynchronous; cancelling, switching account or leaving Home before the save records nothing.

Current Home policy allows one completed exchange per registered player per launch. Recent bank lines are ephemeral, account-isolated, and they protect an expanded session policy without changing the saved-player contract. Existing synced story-choice history avoids repeating scenarios on later launches; it does not store individual variant IDs. An exhausted pool cannot promise indefinite global uniqueness. Studio previews use the same selection logic and no actual player data.

## Release quotas

| Cast | Count | Lines per racer | Total |
| --- | ---: | ---: | ---: |
| Main (Blue, Red, Green, Yellow) | 4 | 50 | 200 |
| Starter racers | 16 | 50 | 800 |
| **Bank** | **20** | **50** | **1,000** |

Each driver has ten variants in each state bucket: two or three lines per intention in each bucket. Neutral variants are distributed across their own signature and compatible shared racing and garage stories. The original 40 pilot IDs and texts are retained. Each racer has at least two explicit result-slot callbacks in each of the four fact-specific buckets (172 total). The per-driver bank supplements the shared authored catalog; it does not replace every possible scenario or guarantee an unseen line on every launch.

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

- Parse candidate JSON against the schema, then run the project's bank validation and selection tests: `npm exec vitest run tests/domain/dialogueBank.test.ts tests/domain/dialogueBankCoverage.test.ts`.
- Run `node qa/dialogue-bank/audit.mjs` (or supply a candidate JSON path) to report quotas, normalized duplicates and four-word review candidates. Its exit code fails duplicate IDs/text; four-word overlaps are flagged for human review. Before adding rows, check stable ID uniqueness and exact normalized text globally. Compare normalized token four-grams within racer/intention against the accepted bank. Strip punctuation, normalize apostrophes and replace slots with a common marker for this offline review. Flag repeated jokes/concepts even when there is no exact n-gram overlap. Reject a repeat unless the human critic confirms a genuinely different use of a shared racing term.
- Verify a line's exact story tag is known and required slots exactly equal placeholders. Mock all five state buckets, missing/rank-out-of-range facts, long/suspicious names, recent-ID/topic/phrase conflicts and alternate outfits. Check all accepted rows are reachable under their intended context.
- Sample and read the alternatives aloud, including four tone variants for the same choice. Review comedic timing, specificity, age-appropriate language, gameplay advice and personality. Keep the strongest lines; regenerate only missing quota cells.
- Run affected unit/component tests, typecheck, lint, production build and visual review on portrait and landscape. Publish the bundled asset via the normal PR, without adding a model-provider connection or runtime inference dependency.

## Editorial review of the 1,000-line release

Three parallel Terra authoring batches were independently reviewed by another agent, with a follow-up editorial pass for repeated premises, voice, choice fit and fact grounding. The integration review removed additional close cross-racer paraphrases.

| Batch | Rows reviewed | Rows revised from author draft |
| --- | ---: | ---: |
| Main quartet and first three starters | 350 | 92 |
| Middle seven starters | 350 | 102 |
| Remaining six starters | 300 | 59 |
| **Total** | **1,000** | **253** |

The assembled bank passes schema validation and the global ID/text and same-racer/intention four-gram audit. Tests select every row with representative slots, reject contradictory outcomes, and enforce 50 entries per driver and a minimum of two actual result callbacks per personalized state. Related racing concepts may still recur across different characters; exact uniqueness checks do not prove subjective joke quality or indefinite novelty.

## Release limits

Uncovered situations still use their existing authored reactions and correctly grounded greetings. Bank variants are not persisted across app restarts; the 50-choice story sync remains as it was. There is no runtime model, external content request or inference dependency.
