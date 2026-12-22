const NAMED_CAMPAIGNS = 16

interface PaidPurchases {
  count: number
  coins: number
  minPrice: number
  maxPrice: number
}

export interface ShopCampaignTotals {
  revisions: Record<string, PaidPurchases>
  earlier: PaidPurchases | null
}

export function emptyShopCampaignTotals(): ShopCampaignTotals {
  return { revisions: {}, earlier: null }
}

function count(value: number): number {
  if (!Number.isSafeInteger(value) || value < 0) throw new Error('Invalid Shop campaign total.')
  return value
}

function combine(left: PaidPurchases | null | undefined, right: PaidPurchases): PaidPurchases {
  if (!left) return { ...right }
  return { count: count(left.count + right.count), coins: count(left.coins + right.coins),
    minPrice: Math.min(left.minPrice, right.minPrice), maxPrice: Math.max(left.maxPrice, right.maxPrice) }
}

function recordRevision(totals: ShopCampaignTotals, revision: number, purchases: PaidPurchases): void {
  const revisions = Object.keys(totals.revisions)
  if (!totals.revisions[revision] && revisions.length >= NAMED_CAMPAIGNS) {
    const first = Math.min(...revisions.map(Number))
    if (revision < first) {
      totals.earlier = combine(totals.earlier, purchases)
      return
    }
    const evicted = totals.revisions[first]
    if (!evicted) throw new Error('Missing Shop campaign revision.')
    totals.earlier = combine(totals.earlier, evicted)
    delete totals.revisions[first]
  }
  totals.revisions[revision] = combine(totals.revisions[revision], purchases)
}

export function recordCampaignPurchase(totals: ShopCampaignTotals, revision: number, coins: number): void {
  recordRevision(totals, revision, { count: 1, coins, minPrice: coins, maxPrice: coins })
}

export function mergeShopCampaignTotals(target: ShopCampaignTotals, source: ShopCampaignTotals): void {
  if (source.earlier) target.earlier = combine(target.earlier, source.earlier)
  for (const [revision, purchases] of Object.entries(source.revisions)) recordRevision(target, Number(revision), purchases)
}

export function summarizeShopCampaigns(totals: ShopCampaignTotals | undefined, purchaseCount: number, coinsSpent: number) {
  const revisions = Object.entries(totals?.revisions ?? {}).map(([id, purchases]) => ({ revision: Number(id), ...purchases }))
    .sort((left, right) => right.revision - left.revision)
  const earlier = totals?.earlier ?? null
  const attributedCount = revisions.reduce((total, row) => total + row.count, earlier?.count ?? 0)
  const attributedCoins = revisions.reduce((total, row) => total + row.coins, earlier?.coins ?? 0)
  return {
    revisions, earlier,
    unclassified: { count: count(purchaseCount - attributedCount), coins: count(coinsSpent - attributedCoins) },
  }
}
