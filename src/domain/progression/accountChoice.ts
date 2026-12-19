import { isPlayerId } from './playerIdentity.js'

export type AccountChoice = 'guest' | 'existing'
export interface AccountChoiceSummary {
  readonly userId: string
  readonly xp: number
  readonly cans: number
  readonly legendary: number
  readonly revision: number
}
export interface AccountChoiceComparison {
  readonly guest: AccountChoiceSummary
  readonly existing: AccountChoiceSummary
}

function nonnegative(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
}
function summary(value: unknown): AccountChoiceSummary | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  if (!isPlayerId(row.userId) || !nonnegative(row.xp) || !nonnegative(row.cans) ||
      !nonnegative(row.legendary) || !nonnegative(row.revision)) return undefined
  return { userId: row.userId, xp: row.xp, cans: row.cans, legendary: row.legendary, revision: row.revision }
}
export function decodeAccountChoiceComparison(value: unknown): AccountChoiceComparison | undefined {
  if (typeof value !== 'object' || value === null) return undefined
  const row = value as Record<string, unknown>
  const guest = summary(row.guest), existing = summary(row.existing)
  if (!guest || !guest.userId.startsWith('guest_') || !existing || guest.userId === existing.userId) return undefined
  return { guest, existing }
}
