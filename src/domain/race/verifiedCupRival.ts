export type VerifiedCupRival =
  | { readonly kind: 'nearest' | 'personal' | 'leader' }
  | { readonly kind: 'friend'; readonly friendId: string }

export const DEFAULT_VERIFIED_CUP_RIVAL: VerifiedCupRival = { kind: 'nearest' }
