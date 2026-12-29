# Cup and season analytics

Operations → Data analytics → Cups compares the current verified Weekly Cup and
the previous Cup after the dedicated storage cutover. An owner-authenticated
`GET /api/trackforge/admin/analytics?report=cup` reads one aggregate document.
The timer refreshes this document hourly at minute 50 UTC using the effective Cup
calendar, including early handoffs.

- Official starters and finishers count players once per Cup. A start requires a
  server-issued round session. A repeat requires evidence of at least two
  started attempt generations. Session replacement does not count as a repeat.
- The round table counts one issued session per generation and round, with
  verified outcomes and completed historical generations. Round exits describe
  issued rounds on the latest attempt. Quit requires explicit abandonment.
  Unfinished is reported once the Cup is frozen and covers non-retired attempts
  with an issued round but no accepted receipt or explicit quit.
- Verified race time sums the authoritative round times in each latest completed
  generation. Elapsed time runs from the generation's initial admission time to
  the final proof's server admission time. The report displays the elapsed-time
  sample size separately. First-to-last attempt time measures the interval
  between a repeat finisher's first and last verified final submissions.
- Returners started both Cups. Completion intents count durable rewards
  eligibility records. Delivery depends on player inventory settlement.
- The finisher and repeat rates use unique current starters. The return
  rate uses previous starters. New to this comparison means absent in the
  previous Cup, regardless of earlier history. Rate changes are percentage
  points relative to a finalized previous Cup. A current Cup can still grow.
- Run completion uses full attempts. A replaced round session does not add
  a run. Earlier completed and abandoned generations contribute to starts,
  plus the latest generation if entered. Attempts per starter uses those
  starts divided by distinct participants. Older snapshots may lack run
  totals. The round chart divides verified sessions by issued sessions.
- Verified dedicated competition is the coverage boundary. Local/practice
  play, legacy Cups, and overwritten round exit attribution are outside coverage.

Each sample is scoped to two Cup partitions and their selected revisions. It reads
three projected queries per Cup, with caps of 1,000 rows and 12 pages each.
A Cup that reaches its read budget with remaining data is withheld. In-memory
owner intersections and proof joins are discarded after aggregation. The timer
writes no progress and the report contains no player or proof identifiers.

## Forge Pass distribution

Operations → Data analytics → Season reads one aggregate from the existing
analytics store. Each enrolled account contributes to exactly one level from
0 to 20. The report shows the completion percentage, levels earned through
daily sets and through Cups, and players with at least one Cup credit. An
empty snapshot and a missing snapshot are different states. The Season
Studio preview never touches the online report.

Milestones are cumulative shares of enrolled players who reached levels
1, 10 and 20. Mean level includes level 0. Source shares use levels earned.
The snapshot adds the sum of daily levels earned by Cup-credit holders.
This lets the dashboard compare daily levels per enrolled player in the
groups with and without Cup credits, excluding the Cup levels themselves.
Group sizes are shown because small groups can produce large differences.
The comparison describes an association and cannot establish a Cup effect.
A missing group or an older snapshot leaves the comparison unavailable.

At minute 23 of each hour during Winter Legends, the function reads only
daily and Cup credit counts for enrolled accounts. The source is mutable,
so every refresh rebuilds the distribution. It excludes accounts pending
deletion, never stores identifiers, and stops at 20 pages of 250 rows.
If the read exceeds that budget or data is invalid, the previous snapshot
remains visible with its original timestamp and the timer reports an error.
After the season, the refresh runs daily at 00:23 UTC for delayed credits
and account deletions. Measure the query cost in production before raising
the page budget.

The same tab separately reports all-mode reward acceptance and reconciliation
request failures from the existing 24-hour Operations metrics endpoint.
A failed request can recover on retry. This counter cannot determine how
many individual Cup prizes remain undelivered.
