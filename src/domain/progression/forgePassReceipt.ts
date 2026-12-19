import { forgeSpinSourceId, isForgeSpin, type ForgeProgress } from './forgePass.js'
import type { PaintTransaction } from './paintTransaction.js'

/** Bind the committed draw, requested milestone and paint ledger before replacing the local snapshot. */
export function confirmWheelReceipt(body: unknown, progress?: ForgeProgress, receipt?: PaintTransaction) {
  if (!isForgeSpin(body)) throw new Error('Invalid Forge Pass spin.')
  const source = forgeSpinSourceId(body)
  const result = progress?.spins.find(spin => forgeSpinSourceId(spin) === source)
  if (!result || receipt?.type !== 'live-event-reward' || receipt.sourceId !== source ||
    receipt.id !== `paint:${source}` || receipt.delta[result.color] !== 1) {
    throw new Error('Wheel result does not match the paint receipt. Refresh and retry.')
  }
  return result.color
}
