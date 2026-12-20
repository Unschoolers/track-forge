import { FORGE_PASS } from '@/domain/progression/forgePass'

export type RehearsalAction = 'start' | 'advance' | 'close'
export interface RehearsalAccount {
  readonly userId: string
  readonly rehearsal?: { readonly runId: string } | undefined
}

/** Start and close change the account generation. Advancement stays in the
 * same run and generation. Check both the response and the current snapshot. */
export function isExpectedRehearsalTransition(kind: RehearsalAction,
  before: { owner: string; epoch: number; runId: string | undefined },
  after: { result: RehearsalAccount; current: RehearsalAccount | null | undefined; epoch: number | undefined }): boolean {
  const { owner, epoch, runId: previousRun } = before
  const { result, current, epoch: currentEpoch } = after
  if (result.userId !== owner || current?.userId !== owner) return false
  const nextRun = result.rehearsal?.runId
  if (current.rehearsal?.runId !== nextRun) return false
  if (kind === 'start') return !previousRun && Boolean(nextRun) && currentEpoch === epoch + 1
  if (kind === 'close') return Boolean(previousRun) && !nextRun && currentEpoch === epoch + 1
  return Boolean(previousRun) && nextRun === previousRun && currentEpoch === epoch
}

/** A scoped response can omit the pre-launch availability marker. */
export function canShowRehearsalControls(account: {
  readonly rehearsalAvailable?: true | undefined
  readonly rehearsal?: { readonly expiresAt: number } | undefined
} | null | undefined, now: number): boolean {
  if (!account || now >= FORGE_PASS.startsAt) return false
  return account.rehearsalAvailable === true || Boolean(account.rehearsal && now < account.rehearsal.expiresAt)
}
