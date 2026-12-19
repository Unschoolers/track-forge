/** Inactivity policy uses a conservative grace for batched activity writes. */
export const GUEST_ACTIVITY_WRITE_INTERVAL_MS = 60 * 60_000
export const GUEST_INACTIVITY_MS = 30 * 24 * 60 * 60_000
export const GUEST_RETENTION_AGE_MS = GUEST_INACTIVITY_MS + GUEST_ACTIVITY_WRITE_INTERVAL_MS
