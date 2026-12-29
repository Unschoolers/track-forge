export function isRecordBank(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** A missing bank is empty. Preserve unreadable data so a later retry can recover it. */
export function parseRecordBank(source: string | null | undefined): Record<string, unknown> | undefined {
  if (source === undefined) return undefined
  if (source === null) return {}
  try {
    const value: unknown = JSON.parse(source)
    return isRecordBank(value) ? value : undefined
  } catch {
    return undefined
  }
}
