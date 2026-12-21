import { PASS_NAME } from '../gameBrand.js'
import { decodeForgeSpinBatch, forgeSpinSourceId, isForgeSpin, type ForgeProgress } from './forgePass.js'
import type { PaintTransaction } from './paintTransaction.js'

/** Bind the committed draw, requested milestone and paint ledger before replacing the local snapshot. */
export function confirmWheelReceipt(body: unknown, progress?: ForgeProgress, receipt?: PaintTransaction) {
  if (!isForgeSpin(body)) throw new Error(`Invalid ${PASS_NAME} spin.`)
  const source = forgeSpinSourceId(body)
  const result = progress?.spins.find(spin => forgeSpinSourceId(spin) === source)
  if (!result || receipt?.type !== 'live-event-reward' || receipt.sourceId !== source ||
    receipt.id !== `paint:${source}` || receipt.delta[result.color] !== 1) {
    throw new Error('Wheel result does not match the paint receipt. Refresh and retry.')
  }
  return result.color
}

/** Every requested slot must have its own matching, single-can receipt. */
export function confirmWheelBatchReceipts(spins: unknown, progress: ForgeProgress | undefined, receipts: readonly PaintTransaction[] | undefined) {
  const batch = decodeForgeSpinBatch(spins)
  if (!batch || !receipts || receipts.length !== batch.length) throw new Error(`Invalid ${PASS_NAME} batch receipt.`)
  return batch.map((spin, index) => {
    const receipt = receipts[index]
    const color = confirmWheelReceipt(spin, progress, receipt)
    if (!receipt || Object.keys(receipt.delta).length !== 1) throw new Error(`Invalid ${PASS_NAME} batch paint.`)
    return color
  })
}
