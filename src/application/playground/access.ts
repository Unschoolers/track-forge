import type { CloudAccountIdentity } from '../progression/cloudAccountAccess'

/** Presentation only. The API rechecks the configured owner and live Google binding on every upload. */
export function playgroundAuthor(account: CloudAccountIdentity | undefined): true | undefined {
  return account?.accountKind === 'registered' && account.ownerPremium === true && !account.rehearsal ? true : undefined
}

export function canAuthorPlayground(state: { readonly playgroundAuthor?: true | undefined }): boolean {
  return state.playgroundAuthor === true
}
