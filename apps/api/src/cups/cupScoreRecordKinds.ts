export const WITHDRAWN_CUP_RANK = 'casual-cup-withdrawn-rank' as const
export const UNRANKED_CUP_RETIREMENT = 'official-cup-retired' as const

export function isRetiredCupScore(row: { readonly kind: string } | null | undefined): boolean {
  return row?.kind === UNRANKED_CUP_RETIREMENT || row?.kind === WITHDRAWN_CUP_RANK
}
