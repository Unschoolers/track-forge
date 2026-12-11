# Moderation for public tracks and Cup results

The marketplace stays enabled and public to signed-in players. Downloading, voting,
sharing nearby and the rules for publishing a signed, raceable track with a creator
ghost are unchanged. A signed-in player with initialized cloud progress accepts the current
community rules once, on the first affirmative sharing or publishing action (including friend
challenges, winning ghost replies, marketplace tracks and Cup results). The authenticated
accept-community-policy action stores the version and timestamp on the existing player progress
record; subsequent account snapshots carry the accepted version across devices. The write is
idempotent, uses the existing ETag guard and does not change currency. No extra read is needed
on the regular inventory sync. A policy version change requires new acceptance; existing accounts
without a receipt are prompted once. Authentication-only previews and uninitialized inventories
retain per-action consent. All existing submission endpoints still reject missing or older versions;
older clients retain their existing prompts. Existing publications stay readable and reportable.

## Player controls

On a marketplace item owned by another player, open **Creator actions**, then **Report or block** to access
**Report track**, **Report creator** and **Block creator**. Reports are limited
to a fixed list of reasons and the specific viewed revision. The server derives
the target from the publication, not from a caller-supplied identity. A duplicate
does not create another report or consume quota; each account can file up to 20
new reports per UTC day. Expand **Community safety** below the marketplace
tracks, then choose **Blocked creators** to view the list and unblock.
Blocking filters catalog results, including search, and rejects downloads and votes
for that creator, even by direct link. Existing offline copies are not erased.

Cup results remain public after the racer explicitly chooses publication. After the current rules
are accepted, finishing a Cup asks only whether to publish the result, not to accept the rules again.
Declining saves the result locally; Completed Cups allows publishing later. New
publications (including retries) need an up-to-date client. Use **Report or block**
on a public standings row to report the result or racer, or block the racer.
Expand **Community safety** below the standings and choose **Blocked racers** to
unblock from the Cup. Linked Cup results and marketplace tracks share a
block. Historic rows with no creator key can only be blocked on that entry; the
server never guesses a creator from a name. Blocking or takedown masks the name
as **Hidden racer** and withholds a matching Weekly leader replay. Times, rank,
and podium eligibility stay intact. If the actual leader is hidden, the game
simply has no leader replay for that viewer.

## Review and takedown

For a solo operator, use the [admin dashboard](admin-dashboard.md) once daily during the closed test and public release. The terminal workflow below remains a fallback. Escalate immediate
safety issues promptly. Do not expose the Azure function-specific key to a game
client, put it in a URL, or paste it into chat. Send report identifiers only in the request body, not in URLs. Use the existing Function App's
HTTPS host and a secure local terminal; the route has no browser CORS.

| Request at `/api/trackforge/community/review` | Outcome |
|---|---|
| GET | Oldest 50 unresolved reports, including any action to retry, and minimal current publication metadata |
| POST `{"reporter":"…","reportId":"…","action":"inspect"}` | Reported track export or Cup name and replay, if the exact revision is still available |
| POST `{"reporter":"…","reportId":"…","action":"dismissed"}` | Close after review |
| POST same IDs with `"action":"track-hidden"` | Hide the exact reported revision for all viewers; the same publication cannot be reactivated by republishing |
| POST same IDs with `"action":"cup-entry-hidden"` | Mask the reviewed Cup name and withhold its ghost without changing rank |
| POST same IDs with `"action":"creator-suspended"` | Hide marketplace content and linked Cup identities and ghosts; prevent new public submissions |
| POST `{"creatorKey":"…","action":"unsuspend-creator"}` | Reverse a creator suspension; this does not restore an individually removed publication |

Use the `x-functions-key` header for each request. Treat reports and creator
identifiers as private. Do not copy out report data beyond what is necessary for
moderation. If the publication changed, review a fresh report or dismiss rather
than hiding a different revision. The queue persists an in-progress decision;
retry that same decision after a transient error. Review from two synthetic
accounts on a non-production dataset before enabling this workflow on the live
service. Test submit, duplicate report, block, direct URL denial, unblock, operator
key rejection, takedown, suspension, and account deletion. No migration or new
Cosmos container is required. Reports and block lists are owned by the reporting
account; existing account purge removes them. A suspension stores only a derived
creator key in the moderation registry, not an email or a Google identifier. Legacy Cup reports are marked `cupLegacy`;
use entry takedown, not creator suspension, since these rows cannot reliably be
attributed across boards.

## Play release checks

- Verify the market controls in a Play-distributed Android build; deploy the API
  before testing that build. Check the expired-client publishing error as well.
- In a synthetic Weekly Cup, confirm both consent paths, report a public entry,
  and test block/unblock from a second account. Verify that the affected viewer
  cannot fetch the leader ghost while blocked, that an untargeted viewer can,
  and that an operator takedown withholds it for both without changing ranks.
  Also exercise an archived unlinked Cup entry and the stale-revision response.
- Verify account deletion on a synthetic account and review the latest
  [Google Play user-generated content policy](https://support.google.com/googleplay/android-developer/answer/9876937).
