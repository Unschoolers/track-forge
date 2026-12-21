import { PAINT_IDS } from '../../../../src/domain/progression/carPaint.js'
import { forgeSpinSourceId } from '../../../../src/domain/progression/forgePass.js'
import { decodeSpinRequest } from '../../../../src/domain/progression/seasonProgress.js'
import type { PaintTransaction } from '../../../../src/domain/progression/paintTransaction.js'
import { createRewardGrant, type RewardGrant } from '../../../../src/domain/progression/rewardGrant.js'

/** Only the registered Forge spin receipt identifies a Season Pass reward. */
function forgeSeasonId(sourceId: string): string | undefined {
  const [event, pass, seasonId, day, lane, ...extra] = sourceId.split(':')
  if (event !== 'event' || pass !== 'forge' || !seasonId || !day || !lane || extra.length) return
  const spin = decodeSpinRequest({ seasonId, day: Number(day), lane })
  if (spin && forgeSpinSourceId(spin) === sourceId) return spin.seasonId
}

function rewardSource(transaction: PaintTransaction) {
  const sourceId = transaction.sourceId
  switch (transaction.type) {
    case 'quest-reward': return { sourceType: 'quest', sourceId } as const
    case 'inbox-gift': return { sourceType: 'gift', sourceId } as const
    case 'driver-level-reward': return { sourceType: 'driver', sourceId } as const
    case 'live-event-reward': {
      const seasonId = forgeSeasonId(sourceId)
      return seasonId
        ? { sourceType: 'season-pass', sourceId, seasonId } as const
        : { sourceType: 'live-event', sourceId } as const
    }
    default: return undefined
  }
}

/** Project a committed receipt without creating another grant record. */
export function paintRewardGrant(userId: string, transaction: PaintTransaction): RewardGrant | undefined {
  const source = rewardSource(transaction)
  if (!source) return
  const amounts = PAINT_IDS.map(color => transaction.delta[color] ?? 0)
  if (amounts.some(amount => !Number.isSafeInteger(amount) || amount < 0)) return
  const items = PAINT_IDS.flatMap((color, index) => {
    const quantity = amounts[index]
    return quantity ? [{ rewardId: color, kind: 'paint' as const, quantity }] : []
  })
  if (!items.length) return
  return createRewardGrant({ userId, ...source, grantedAt: transaction.timestamp, isTest: false, items })
}
