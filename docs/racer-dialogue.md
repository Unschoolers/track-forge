# Home racer conversations

A registered player can complete one exchange per app launch. The equipped racer's speech bubble opens four authored responses. The chosen tone, earlier choices and the driver's published personality shape the exchange. Dismissing it ends the conversation for this launch. Guests and rehearsal accounts are excluded.

## Reply generation

The Android app, web game and PWA offer a **105 MB** download after the player selects their first response. No model is fetched on launch, on opening the conversation or on viewing the editor. Download progress and the three typing dots are separate states. Players can cancel or retry. A cancelled or failed exchange creates no history entry.

- Each install uses [SmolLM2-135M-Instruct Q4_K_M](https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/tree/09816acd5d99df7be770d85ea30822623dab342c). The 105,454,432-byte GGUF stays outside the release packages. The client verifies its length and SHA-256 before committing it to Cache Storage. Update the URL, size, digest, UI label and tests together if the model changes.
- All racers share one copy per origin and device profile. Clearing app storage, cache eviction or changing the pinned revision can prompt another download. The download uses Hugging Face and its file distribution service without credentials or a referrer.
- The Android package includes the pinned Wllama runtime and about 10 MB of WebAssembly. The web game and PWA load the same build assets from their own origin. The app imports the runtime only for a reply. It runs a single CPU worker with a 512-token context, a 25-token completion cap and a 45-second deadline. The model writes the entire reply, starting from an empty assistant turn. It sees the driver’s personality, the opening, the selected answer and one goal for the chosen tone. An optimistic choice prompts a playful challenge, anger calls for de-escalation, pessimism calls for encouragement and sarcasm invites a joke. Scripted reactions remain in Studio previews. The app releases the worker after each reply and cancels it when leaving Home.
- Each prompt asks for a new detail and tells the racer to avoid repeating either speaker. A frequency penalty discourages repeated tokens. The grammar targets one sentence of 3–11 words instead of cutting the model off after 48 characters. The existing 90-character output check still applies. If a whole line copies a phrase from either speaker, loops a word or pair, or reuses a three-word sequence, the game asks for a new angle once. Both attempts share one loaded worker and deadline. A second repeat shows the existing retry action without recording a choice. These measures do not guarantee originality or appropriate language. Generated text is never saved as memory, and the model does not see earlier generated lines.
- Generation needs no inference service. A signed-in session, the app assets, the runtime and the cached weights must all be available. A cold web launch still requires access to the game. Studio previews use the authored script.
- The web policy permits WebAssembly compilation and keeps JavaScript eval disabled. Only the pinned model path and its file delivery host are added to the connection list. When changing revisions, update the policy and verify the actual HTTP redirect with a browser.

## What syncs

The game keeps up to 50 completed exchanges per registered account and racer. Alternate outfits of the same driver share a history. A record contains a UUID, timestamp, story ID, voice, tone and optional recalled tone. The game never persists or uploads generated sentences. The model host receives no dialogue or account identifiers.

The authenticated GET and POST endpoint at `trackforge/racer-dialogue-memory/{id}` uses the session owner. The server validates each entry, checks eligibility before creating a new history and merges by UUID, then orders by timestamp and ID. It stores one document per racer in the owner's players partition. Conditional writes retry conflicts and participate in the account deletion fence and partition sweep. No history is written to progression, inventory, race logs or replays.

The player can start an exchange after at most 850 ms of waiting for cloud history. Pending choices remain isolated by owner in device storage and retry on Home, foreground and connectivity changes. A stale response cannot overwrite a newer pending choice or cross an account boundary.

## Publishing and rollout

In **Content Studio → Racers**, select a racer, choose a voice and conversation topic, try a reply, then publish the personality. The authenticated admin route at `trackforge/admin/racer-personality/{id}` checks the expected revision. The read-only endpoint at `trackforge/racer-personality/{id}` publishes only the profile. The app uses a cached or bundled personality when disconnected. The editor cannot modify the model prompt or write player history.

Deploy the API before the admin site and game. Both new document types are created on demand. No account migration, physics change, new configuration or rewards are required. To roll back, restore the previous clients first. Existing documents can remain in place and are ignored by older versions.

## Release checks

Run the dialogue domain, Home UI, cache, inference, cloud sync and Studio personality tests. Include the API history, personality and account deletion integration suites. On a physical Android device, verify first-use download consent, cancellation, storage failure, process restart, offline reuse in an authenticated session, a second racer, and worker shutdown on entering a race. Check response quality and timings on target hardware before release. A grammar constrains length and punctuation but cannot guarantee a coherent reply.
