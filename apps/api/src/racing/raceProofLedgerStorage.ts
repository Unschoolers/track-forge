import { cosmosContainer } from '../infrastructure/cloudCosmos.js'
import type { ApiConfig } from '../infrastructure/config.js'
import { isConflictError, isNotFoundError, isPreconditionFailedError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'
import { requireAccountNotDeleting } from '../account/accountDeletionStore.js'
import { RACE_LEDGER_ID, RaceProofSessions, type RaceProofLedger, type RaceProofLedgerStore } from './raceProofLedger.js'

/** Existing players partition (/userId); one bounded document, no new container.
 * The account purge already deletes all owned items in this partition. */
export function cosmosRaceProofLedger(config: ApiConfig): RaceProofLedgerStore {
  const container = cosmosContainer(config, 'players')
  return {
    async read(userId) {
      await requireAccountNotDeleting(config, userId)
      try {
        const { resource } = await withCosmosRetry(() => container.item(RACE_LEDGER_ID, userId).read<RaceProofLedger & { _etag: string }>())
        if (!resource) return null
        if (!resource._etag) throw new Error('Race ledger is missing its ETag.')
        const { id, kind, entries } = resource
        return { ledger: { id, kind, userId: resource.userId, entries }, etag: resource._etag }
      } catch (error) {
        if (isNotFoundError(error)) return null
        throw error
      }
    },
    async write(ledger, etag) {
      await requireAccountNotDeleting(config, ledger.userId)
      try {
        if (etag) await container.item(ledger.id, ledger.userId).replace(ledger, { accessCondition: { type: 'IfMatch', condition: etag } })
        else await container.items.create(ledger)
        return true
      } catch (error) {
        if ((!etag && isConflictError(error)) || (etag && isPreconditionFailedError(error))) return false
        throw error
      }
    },
  }
}
export function raceProofSessions(config: ApiConfig): RaceProofSessions {
  return new RaceProofSessions(cosmosRaceProofLedger(config))
}
