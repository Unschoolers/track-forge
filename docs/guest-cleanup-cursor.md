# Guest cleanup scan cursor

The guest cleanup timer processes one bounded candidate page per invocation.
It saves the continuation and scan start time in the existing players container,
in the reserved `guest-cleanup-cursor-v1` partition. Each resumed page uses the
same retention cutoff. Conditional cursor updates tolerate overlapping timer
runs; candidate claims remain individually fenced and may safely be replayed.
The deletion grace period starts when a candidate is claimed, not when the scan
began. A failed scan is logged and does not block already queued deletions.

A scan stops with a logged error after 10,000 pages or an invalid cursor. This
bound prevents an endlessly cycling continuation from consuming resources.
Investigate the continuation and data before resetting the cursor; a reset
restarts discovery, and already claimed identities cannot be claimed again.
Monitor scan errors and the age of the cursor for stalled discovery. No new
Cosmos container is required.
