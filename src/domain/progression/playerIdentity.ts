/** Stable player IDs are independent of account kind. */
export function isPlayerId(value: unknown): value is string {
  return typeof value === 'string' && (/^[0-9]{1,128}$/.test(value) || /^guest_[a-f0-9]{32}$/.test(value))
}
