# Public track moderation

The marketplace stays enabled and public to signed-in players. Downloading, voting,
sharing nearby and the rules for publishing a signed, raceable track with a creator
ghost are unchanged. A new publication or update requires accepting the current
community rules in the publish dialog. The API rejects missing or older versions,
so using an old client does not bypass acceptance; older clients can still browse,
download and unpublish. Existing publications stay readable and reportable.

## Player controls

On a marketplace item owned by another player, **Report or block** opens
**Report track**, **Report creator** and **Block creator**. Reports are limited
to a fixed list of reasons and the specific viewed revision. The server derives
the target from the publication, not from a caller-supplied identity. A duplicate
does not create another report or consume quota; each account can file up to 20
new reports per UTC day. **Blocked creators** opens the list and allows unblocking.
Blocking filters catalog results, including search, and rejects downloads and votes
for that creator, even by direct link. Existing offline copies are not erased.

## Review and takedown

Before the Play test, assign a primary and backup reviewer. Check the queue every
day during the closed test and once the marketplace is public. Escalate immediate
safety issues promptly. Do not expose the Azure function-specific key to a game
client, put it in a URL, or paste it into chat. Send report identifiers only in the request body, not in URLs. Use the existing Function App's
HTTPS host and a secure local terminal; the route has no browser CORS.

| Request at `/api/trackforge/community/review` | Outcome |
|---|---|
| GET | Oldest 50 unresolved reports, including any action to retry, and minimal current publication metadata |
| POST `{"reporter":"…","reportId":"…","action":"inspect"}` | Reported public track export for offline inspection, if that revision is still available |
| POST `{"reporter":"…","reportId":"…","action":"dismissed"}` | Close after review |
| POST same IDs with `"action":"track-hidden"` | Hide the exact reported revision for all viewers; the same publication cannot be reactivated by republishing |
| POST same IDs with `"action":"creator-suspended"` | Hide that creator's marketplace content and prevent further marketplace publication |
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
creator key in the moderation registry, not an email or a Google identifier.

## Play release checks

- Verify the market controls in a Play-distributed Android build; deploy the API
  before testing that build. Check the expired-client publishing error as well.
- This PR covers the marketplace, not Weekly Cup. Cup leaderboards and leader
  ghosts expose player-chosen names, including historical entries that store no
  direct owner key. Their reporting/blocking path still needs review before
  claiming Play-wide user-content coverage; do not assume the marketplace controls
  automatically apply there.
- Verify account deletion on a synthetic account and review the latest
  [Google Play user-generated content policy](https://support.google.com/googleplay/android-developer/answer/9876937).
