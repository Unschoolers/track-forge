import type { Container } from '@azure/cosmos'
import { FORGE_PASS } from '../../../../src/domain/progression/winterEdition.js'
import { isNotFoundError, withCosmosRetry } from '../infrastructure/cosmosErrors.js'

const PARTITION = 'forge-levels-v1'
const PAGE_SIZE = 250
const MAX_PAGES = 20
type Credits = { days: number; cups: number }

function emptySnapshot() {
  return { levels: Array<number>(FORGE_PASS.levels + 1).fill(0), dailyLevels: 0, cupLevels: 0, cupDrivers: 0, cupDailyLevels: 0 }
}
type Totals = ReturnType<typeof emptySnapshot>
type Snapshot = Omit<Totals, 'cupDailyLevels'> & { cupDailyLevels?: number; caughtUpAt: number }

function record(totals: Totals, { days, cups }: Credits) {
  const level = days + cups
  if (!Number.isSafeInteger(days) || !Number.isSafeInteger(cups) || days < 0 || cups < 0 || level > FORGE_PASS.levels)
    throw new Error('Invalid Forge Pass level in season analytics.')
  totals.levels[level]++
  totals.dailyLevels += days
  totals.cupLevels += cups
  if (cups) {
    totals.cupDrivers++
    totals.cupDailyLevels += days
  }
}

// Pass progress is mutable. Rebuild from one row per enrolled account so an
// equipment change, a retried proof or an inventory sync never adds a driver.
export async function projectSeason(players: Container, store: Container, now: number) {
  if (now < FORGE_PASS.startsAt) return
  const totals = emptySnapshot()
  const iterator = players.items.query<Credits>({
    query: 'SELECT ARRAY_LENGTH(c.forgePass.days) AS days, ' +
      'IIF(IS_DEFINED(c.forgePass.cups), ARRAY_LENGTH(c.forgePass.cups), 0) AS cups FROM c ' +
      'WHERE c.id = "progress" AND c.forgePass.seasonId = @season AND NOT IS_DEFINED(c.accountDeletionRequestedAt)',
    parameters: [{ name: '@season', value: FORGE_PASS.id }],
  }, { maxItemCount: PAGE_SIZE })
  for (let i = 0; i < MAX_PAGES && iterator.hasMoreResults(); i++) {
    const page = await withCosmosRetry(() => iterator.fetchNext())
    for (const row of page.resources) record(totals, row)
  }
  if (iterator.hasMoreResults()) throw new Error('Season analytics exceeded the page budget. Previous snapshot retained.')
  const snapshot = { id: FORGE_PASS.id, projection: PARTITION, caughtUpAt: now, ...totals }
  await withCosmosRetry(() => store.items.upsert(snapshot))
}

export async function readSeasonAnalytics(store: Container) {
  const identity = { report: 'season' as const, seasonId: FORGE_PASS.id }
  try {
    const { resource } = await withCosmosRetry(() => store.item(FORGE_PASS.id, PARTITION).read<Snapshot>())
    if (resource) {
      const { levels, dailyLevels, cupLevels, cupDrivers, cupDailyLevels, caughtUpAt } = resource
      return { ...identity, levels, dailyLevels, cupLevels, cupDrivers, cupDailyLevels: cupDailyLevels ?? null, caughtUpAt }
    }
  } catch (error) {
    if (!isNotFoundError(error)) throw error
  }
  return { ...identity, ...emptySnapshot(), caughtUpAt: null }
}
