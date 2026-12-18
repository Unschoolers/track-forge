import { PAINT_IDS, paintTotal, type PaintInventory } from '../../../../src/domain/progression/carPaint.js'
import { HttpError } from '../http/http.js'
import { HTTP_STATUS } from '../http/httpStatus.js'
import { ensurePaintLedger, paintGiftOperations } from './repository.js'
import { createPaintGift, decodePaintGiftRequest, validatePaintGift, type PaintGiftRequest, type PaintGiftRecord } from './paintGiftRecord.js'
import { giftTransactionStore, requireObservedPlayer } from './giftTransactionStore.js'

function applySelection(inventory: PaintInventory, gift: PaintGiftRecord): PaintInventory {
  if (paintTotal(inventory) > Number.MAX_SAFE_INTEGER - gift.quantity)
    throw new HttpError(HTTP_STATUS.conflict, 'Inventory limit reached.')
  const next = { ...inventory }
  for (const color of PAINT_IDS) next[color] += gift.selection[color] ?? 0
  return next
}

const store = giftTransactionStore<PaintGiftRequest, PaintGiftRecord>({
  kind: 'paint-gift',
  decode: decodePaintGiftRequest,
  validate: validatePaintGift,
  async authorize(_config, userId, request, now) {
    return createPaintGift(userId, request, now)
  },
  matches(saved, request) {
    return saved.rewardKind === request.rewardKind && saved.quantity === request.quantity &&
      (saved.rewardKind !== 'paint-can' || request.rewardKind !== 'paint-can' || saved.color === request.color)
  },
  owns: () => false,
  async planClaim(config, observed, gift, now) {
    // Lazy ledger initialization happens only after validating the receipt and claim window.
    const current = observed.paintSequence === undefined
      ? requireObservedPlayer(await ensurePaintLedger(config, observed.userId, now)) : observed
    const inventory = applySelection(current.ledger.inventory, gift)
    return { status: 'claimed', operations: paintGiftOperations(current, inventory, gift.key, now) }
  },
})

export const readPaintGift = store.read
export const issuePaintGift = store.issue
export const claimPaintGift = store.claim
export const revokePaintGift = store.revoke
