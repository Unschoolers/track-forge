export type RehearsalAction = 'start' | 'advance' | 'close'
export interface RehearsalAccount {
  readonly userId: string
  readonly rehearsal?: { readonly runId: string } | undefined
}

/** Start and close change the account generation. Advancement stays in the
 * same run and generation. Check both the response and the current snapshot. */
export function isExpectedRehearsalTransition(kind: RehearsalAction, owner: string, epoch: number,
  previousRun: string | undefined, result: RehearsalAccount, current: RehearsalAccount | null | undefined,
  currentEpoch: number | undefined): boolean {
  if (result.userId !== owner || current?.userId !== owner) return false
  const nextRun = result.rehearsal?.runId
  if (current.rehearsal?.runId !== nextRun) return false
  if (kind === 'start') return !previousRun && Boolean(nextRun) && currentEpoch === epoch + 1
  if (kind === 'close') return Boolean(previousRun) && !nextRun && currentEpoch === epoch + 1
  return Boolean(previousRun) && nextRun === previousRun && currentEpoch === epoch
}
