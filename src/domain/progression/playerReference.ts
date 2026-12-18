const REFERENCE_HEX_LENGTH = 24

/** Public player IDs are derived from the authenticated account identity. */
export function playerReferenceInput(accountId: string): string {
  return `trackforge:player-reference:v1:${accountId}`
}

export function isPlayerReference(value: unknown): value is string {
  return typeof value === 'string' && /^TF-[A-F0-9]{24}$/.test(value)
}

export function formatPlayerReference(hash: string): string {
  if (!/^[a-fA-F0-9]{64}$/.test(hash)) throw new Error('Invalid SHA-256 hash.')
  return `TF-${hash.slice(0, REFERENCE_HEX_LENGTH).toUpperCase()}`
}
