export type AdminPlayerData = Record<string, unknown>

export function playerRecord(value: unknown): AdminPlayerData | undefined {
  return value && typeof value === 'object' && !Array.isArray(value) ? value as AdminPlayerData : undefined
}

export function validCount(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
