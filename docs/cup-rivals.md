# Cup rivals

## Classic and Curated

At the start of a connected Cup, the client requests the current overall leader using the Cup leaderboard endpoint with `response=leader-ghost`, `board=classic-v2` or `board=curated-v2`, and `difficulty=normal`. The request has no week. A usable leader replay stays with the attempt across rounds and reloads. If the leader lacks a usable replay or the request fails, each round uses the compatible local personal best when available. Otherwise the driver races solo. The ghost visibility preference still applies.

Finish Cup publishes a complete set of bounded round replays when available. The recordings must match the order, stock car, settings, revisions and submitted times and fit the existing 900,000-character budget. A run without recordings can still post a time. Only the leading eligible result supplies a ghost, so a faster time without a replay leaves no world ghost. These recordings are visual guides for casual competition. They confer no verification or rewards.

## Weekly World Cup

The current verified Weekly Cup supports four replay targets and defaults to World leader. The compact rival row shows the current target and offers Change for selecting another target. Nearest chooses the closest eligible Cup finish strictly faster than the player’s published verified best. Personal best replays the player’s own published best for that Cup. Friend looks up an accepted friend’s published verified best. World leader uses the existing first-place replay selection. Equal elapsed times share placement. If an explicitly selected target has no available replay before a rival is pinned, the game tries the World leader once. The selected replay or fallback is pinned for the attempt. If no replay is available, or loading fails, the round can be raced solo. A pinned rival is never replaced mid-attempt.

## Server contract

The authenticated Cup board GET accepts optional parameters on `response=verified-leader-ghost`. The request still requires the current `weekly-v2` event and a zero-based `round`.

| Parameter | Meaning |
| --- | --- |
| `rival` | `nearest`, `personal`, `friend`, or `leader`. With no parameter the response keeps its legacy world-leader behavior and shape. |
| `friendId` | Required for `friend` only. This is the viewer’s opaque accepted friendship ID from the Friends response. |
| `projection` | Optional projection ID from a prior round. A different eligible target returns HTTP 409 so later rounds cannot silently change opponents. |

An explicit rival request echoes its mode in the response alongside `leader`. The existing `leader` field contains either one bounded, verified replay or `null` when an eligible replay is unavailable. The nearest lookup reads continuation pages within the Cup partition. Tied available rivals use stable score record order, and an already pinned rival remains selected while tied for the closest faster time. If the bounded lookup cannot resolve a target, the API returns HTTP 503 so the game can show temporary unavailability. Anonymous finishes keep their rank and have no replay. Moderated or blocked identities cannot supply rival ghosts, and friend reads recheck acceptance, suspension, and blocks in both directions before delivery.

The replay is bound to the selected Cup revision, course, round, and published proof receipt. Its frames are visual and do not affect racing physics, verification, standings, XP, or rewards. The endpoint returns no account or proof identifiers. Historical Cup boards retain their existing behavior and follow the existing replay retention policy.
