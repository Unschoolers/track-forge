import type { PlayerProgress } from './progress.js'
import type { GiftReceipt } from './giftReceipt.js'
import { giftTransactionStore, progressGuard, type GiftPatch, type GiftRequest, type GiftTransactionAdapter } from './giftTransactionStore.js'

export interface CosmeticGiftAdapter<Request extends GiftRequest, Receipt extends GiftReceipt>
  extends Omit<GiftTransactionAdapter<Request, Receipt>, 'planClaim'> {
  grant(current: PlayerProgress, gift: Receipt): readonly GiftPatch[]
}

/** Unique cosmetic grants use only reviewed ownership patches. */
export function cosmeticGiftStore<Request extends GiftRequest, Receipt extends GiftReceipt>(adapter: CosmeticGiftAdapter<Request, Receipt>) {
  return giftTransactionStore<Request, Receipt>({
    ...adapter,
    async planClaim(_config, current, gift) {
      if (adapter.owns(current, gift)) return { status: 'already-owned', operations: [progressGuard(current, [])] }
      const patches = adapter.grant(current, gift)
      if (!patches.length) throw new Error('Gift adapter returned no ownership change.')
      return { status: 'claimed', operations: [progressGuard(current, patches)] }
    },
  })
}
