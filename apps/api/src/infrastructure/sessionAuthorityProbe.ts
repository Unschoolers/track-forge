import { randomUUID } from 'node:crypto'
import { CosmosClient, type Container } from '@azure/cosmos'
import { ManagedIdentityCredential } from '@azure/identity'
import type { ApiConfig } from './config.js'
import { cosmosAccountTopology, cosmosContainer } from './cloudCosmos.js'
import { competitionFenceId, partitionReadOptions } from './cosmosAuthority.js'
import { isNotFoundError, withCosmosRetry } from './cosmosErrors.js'

type ProbeName = 'players' | 'inbox' | 'records'
type Topology = Awaited<ReturnType<typeof cosmosAccountTopology>>
interface ProbeContext {
  readonly writer: Container
  readonly reader: Container
  readonly name: ProbeName
  readonly partition: string
  readonly account: Topology
}
const PROBE_ID = 'session-authority-probe'
const PROBE_KIND = 'session-authority-diagnostic'

async function cleanupItem(container: Container, id: string, partition: string): Promise<void> {
  try { await withCosmosRetry(() => container.item(id, partition).delete()) }
  catch (error) { if (!isNotFoundError(error)) throw error }
}

async function proveFreshRead(context: ProbeContext): Promise<void> {
  const { writer, reader, name, partition, account } = context
  const field = name === 'records' ? 'leaderboardId' : 'userId'
  const original = { id: PROBE_ID, [field]: partition, kind: PROBE_KIND, value: 1 }
  await writer.items.create(original)
  // Prime an independent SDK session, then make a write with the other client.
  await reader.item(PROBE_ID, partition).read()
  await writer.item(PROBE_ID, partition).replace({ ...original, value: 2 })
  const options = await partitionReadOptions(reader, name, partition, account)
  const point = await reader.item(PROBE_ID, partition).read<{ value: number }>({ ...options })
  if (point.resource?.value !== 2) throw new Error('Session authority diagnostic point read was stale.')
  const result = await reader.items.query<number>({
    query: `SELECT VALUE c.value FROM c WHERE c.${field} = @partition AND c.kind = @kind`,
    parameters: [{ name: '@partition', value: partition }, { name: '@kind', value: PROBE_KIND }],
  }, { ...options, partitionKey: partition }).fetchAll()
  if (result.resources.length !== 1 || result.resources[0] !== 2)
    throw new Error('Session authority diagnostic query was stale.')
  await writer.item(PROBE_ID, partition).delete()
  const fresh = await partitionReadOptions(reader, name, partition, account)
  try {
    const pointAfter = await reader.item(PROBE_ID, partition).read({ ...fresh })
    if (pointAfter.statusCode !== 404 || pointAfter.resource !== undefined)
      throw new Error('Session authority diagnostic absence was stale.')
  } catch (error) { if (!isNotFoundError(error)) throw error }
  if (name === 'players') {
    const residue = await reader.items.query<string>('SELECT VALUE c.id FROM c',
      { ...fresh, partitionKey: partition }).fetchAll()
    if (residue.resources.length) throw new Error('Session authority diagnostic retained an owner marker.')
  }
}

async function checkPartition(context: ProbeContext): Promise<void> {
  const { writer, name, partition } = context
  const errors: unknown[] = []
  try { await proveFreshRead(context) } catch (error) { errors.push(error) }
  try { await cleanupItem(writer, PROBE_ID, partition) } catch (error) { errors.push(error) }
  if (name !== 'players') {
    try { await cleanupItem(writer, competitionFenceId(name), partition) } catch (error) { errors.push(error) }
  }
  if (errors.length) throw new AggregateError(errors, `Session authority diagnostic failed for ${name}.`)
}

/** Deployment-only synthetic probe, using two SDK clients and no real users.
 * A successful probe is necessary evidence, not a proof of all races or of
 * cross-partition erasure completeness. Publication remains guarded. */
export async function checkSessionAuthority(config: ApiConfig): Promise<void> {
  const account = await cosmosAccountTopology(config)
  if (account.consistency !== 'Session' || !account.singleRegion) return
  const independent = new CosmosClient({ endpoint: config.cosmosEndpoint, aadCredentials: new ManagedIdentityCredential() })
  try {
    for (const name of ['players', 'inbox', 'records'] as const) {
      await checkPartition({ writer: cosmosContainer(config, name),
        reader: independent.database(config.databaseId).container(name), name,
        partition: `diagnostic:session-authority:${randomUUID()}`, account })
    }
  } finally { independent.dispose() }
}
