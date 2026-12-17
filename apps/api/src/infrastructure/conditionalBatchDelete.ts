import type { OperationInput } from '@azure/cosmos'

// Cosmos 4.10.2 forwards per-operation ifMatch, but DeleteOperationInput
// omits it. Verify this wire contract in the synthetic deployment probe.
type ConditionalDelete = Extract<OperationInput, { operationType: 'Delete' }> & { readonly ifMatch: string }

export function conditionalBatchDelete(id: string, etag: string): ConditionalDelete {
  if (!id || !etag) throw new Error('Conditional batch deletion requires an ID and ETag.')
  return { operationType: 'Delete', id, ifMatch: etag }
}
