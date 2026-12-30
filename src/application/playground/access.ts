import type { AppSnapshot } from '../appState'
import type { CloudAccount } from '../progression/cloudProgress'

/** Presentation only. The API rechecks the configured owner and live Google binding on every upload. */
export function playgroundAuthor(account: CloudAccount | undefined): true | undefined {
  return account?.accountKind === 'registered' && account.ownerPremium === true && !account.rehearsal ? true : undefined
}

export function canAuthorPlayground(state: AppSnapshot): boolean {
  return state.playgroundAuthor === true
}
