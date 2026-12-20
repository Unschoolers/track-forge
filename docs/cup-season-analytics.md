# Cup and season analytics

Operations → Data analytics → Cups compares the current verified Weekly Cup and
the previous Cup after the dedicated storage cutover. An owner-authenticated
`GET /api/trackforge/admin/analytics?report=cup` reads one aggregate document.
The timer refreshes this document every 15 minutes using the effective Cup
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
- Verified dedicated competition is the coverage boundary. Local/practice
  play, legacy Cups, and overwritten round exit attribution are outside coverage.

Each sample is scoped to two Cup partitions and their selected revisions. It reads
three projected queries per Cup, with caps of 1,000 rows and 12 pages each.
A Cup that reaches its read budget with remaining data is withheld. In-memory
owner intersections and proof joins are discarded after aggregation. The timer
writes no progress and the report contains no player or proof identifiers.
