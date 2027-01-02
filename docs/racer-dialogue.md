# Home racer conversations

A registered player can complete one exchange per app launch. The equipped racer's speech bubble opens four authored responses. The chosen tone, earlier choices and the driver's published personality shape the exchange. Dismissing it ends the conversation for this launch. Guests and rehearsal accounts are excluded. Greeting and reaction bubbles use compact sentence-case conversational typography (about 13–16 CSS px), not the racing title font. The same native action, face-safe placement, focus, and four-choice conversation remain intact; no response text is truncated.

## Authored replies

Android, web and PWA use the same bundled dialogue catalog. The player sees four choices. The selected tone opens its authored reaction after a brief 650 ms thinking ellipsis. No model, inference runtime, model download, separate cache or remote inference service is required. Each reaction is reviewed with its matching player choice; verified player progress and the driver's published voice determine the greeting and scenario. The [pre-generated dialogue bank](dialogue-bank-pipeline.md) supplies slot-filled variants for eligible stories, with the original reaction as coverage for other contexts.

## Shared player memory

Every racer reads the same signed-in account summary, reconstructed locally on every new exchange. The Markdown projection is limited to 500 UTF-16 code units. It includes the latest settled Weekly Cup rank and field size, a recent named Career-observed race when its course identity resolves unambiguously, Career level, active season and pass level, confirmed current daily quest count and selected car when available. It excludes account identifiers, display names, other players' personal data and conversation text. Names are bounded and stripped of prompt delimiters before use. The projection is never stored or transmitted separately; existing progression synchronization supplies cross-device Cup and progression facts. Device-local Career diagnostics are available only on the device that recorded them. Ordinary races without a confirmed position are described by the actual finish or ghost outcome; no position is inferred.

The most relevant available result has a fact-specific, voice-specific greeting and four authored choices. Result-specific histories use fixed registered story IDs without storing the result itself. A new observed event can bring back the same topic; static choices otherwise avoid repetition within the existing history window. Personalized stories are excluded from later callbacks that would lack the original fact.

## Quality and evaluation

Compare dialogue scenarios over all four tones, recent Cup and ghost outcomes, and callback history. Authored reactions preserve the topic and avoid fabricated results. The curated bank contains 50 personality-specific lines per racer (1,000 total); there is no model inference.

## What syncs

The game keeps up to 50 completed exchanges per registered account and racer. Alternate outfits of the same driver share a history. A record contains a UUID, timestamp, story ID, voice, tone and optional recalled tone. The game never persists or uploads dialogue sentences.

The authenticated GET and POST endpoint at `trackforge/racer-dialogue-memory/{id}` uses the session owner. The server validates each entry, checks eligibility before creating a new history and merges by UUID, then orders by timestamp and ID. It stores one document per racer in the owner's players partition. Conditional writes retry conflicts and participate in the account deletion fence and partition sweep. No history is written to progression, inventory, race logs or replays.

The player can start an exchange after at most 850 ms of waiting for cloud history. The completed choice is committed to device storage before its reply appears; failed local saves return to the answer choices so the player can retry. Pending choices remain isolated by owner in device storage and retry on Home, foreground and connectivity changes. Cloud reconciliation retains up to 50 local and server conversations per racer, retrying locally saved records absent from the server rather than deleting them.

## Publishing and rollout

In **Content Studio → Racers**, select a racer, choose a voice and conversation topic, try a reply, then publish the personality. The authenticated admin route at `trackforge/admin/racer-personality/{id}` checks the expected revision. The read-only endpoint at `trackforge/racer-personality/{id}` publishes only the profile. The app uses a cached or bundled personality when disconnected. The editor cannot write player history.

Deploy the API before the admin site and game so validation already recognizes the additional fixed story IDs. Both new document types are created on demand. No account migration, physics change, new configuration or rewards are required. To roll back, restore the previous clients first. Existing documents can remain in place and are ignored by older versions.

## Release checks

Run the dialogue domain, Home UI, cloud sync and Studio personality tests. Include the API history, personality and account deletion integration suites. On a physical Android device, verify portrait/landscape placement, offline dialogue in an authenticated session, process restart, a second racer and exiting Home. Check that completed selections synchronize, the ellipsis is brief, and dismissed conversations never save an answer.
