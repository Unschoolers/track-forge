import type { CloudAccountIdentity } from '../progression/cloudAccountAccess'

/** Drift courses and scores belong to the current local player, including guests. */
export function driftPlayerId(account: CloudAccountIdentity | undefined): string | undefined {
  if (!account || account.rehearsal) return undefined
  return account.accountKind === 'registered' || account.accountKind === 'guest' ? account.userId : undefined
}
