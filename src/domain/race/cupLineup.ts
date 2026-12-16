export const MAX_CUP_ROUNDS = 12

export function validCupLineup(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.length <= MAX_CUP_ROUNDS &&
    value.every(id => typeof id === 'string' && id.length > 0 && id.length <= 120)
}
/** Immutable cup-lineup edit rules; invalid requests never alter the current lineup. */
export function removeCupTrack<T>(lineup: readonly T[], index: number): T[] | null {
  if (!Number.isInteger(index) || index < 0 || index >= lineup.length) return null
  return lineup.filter((_, current) => current !== index)
}

export function moveCupTrack<T>(lineup: readonly T[], index: number, direction: -1 | 1): T[] | null {
  const target = index + direction
  if ((direction !== -1 && direction !== 1) || !Number.isInteger(index) ||
      index < 0 || target < 0 || index >= lineup.length || target >= lineup.length) return null
  const updated = [...lineup]
  const selected = updated[index]
  const displaced = updated[target]
  if (selected === undefined || displaced === undefined) return null
  updated[index] = displaced
  updated[target] = selected
  return updated
}

