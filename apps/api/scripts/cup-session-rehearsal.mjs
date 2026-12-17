import assert from 'node:assert/strict'
import { createHash, randomUUID } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { CosmosClient } from '@azure/cosmos'
import { AzureCliCredential } from '@azure/identity'
import { CUP_CUTOVER_EVIDENCE_ID, CUP_CUTOVER_STORAGE_CHECKS } from '../dist/apps/api/src/cups/cupCutoverEvidence.js'
import { FIRST_PARTITIONED_CUP_WEEK, cupPartitionId } from '../dist/apps/api/src/cups/cupStorageLocation.js'

const REHEARSAL_DB = 'trackforge-cup-rehearsal'
const PRODUCTION_DB = 'trackforge-prod'
const endpoint = new URL(process.env.COSMOSDB_ENDPOINT ?? '')
assert.equal(endpoint.protocol, 'https:')
assert.equal(endpoint.pathname, '/')
assert.ok(!endpoint.username && !endpoint.password && !endpoint.search && !endpoint.hash)
assert.equal(process.env.CUP_REHEARSAL_DATABASE, REHEARSAL_DB, 'Use a dedicated rehearsal database, never production.')
assert.ok(process.argv.includes('--run'), 'Explicit --run required.')
const record = process.argv.includes('--record-cutover')
if (record) {
  assert.ok(process.argv.includes('--confirm-app-rehearsal'), 'Complete the real two-account application rehearsal first.')
  assert.ok(process.argv.includes('--confirm-final-reset'), 'Review the final reset dry run first.')
}
const revision = execFileSync('git', ['rev-parse', 'HEAD'], { encoding: 'utf8' }).trim()
assert.match(revision, /^[a-f0-9]{40}$/)
const createClient = () => new CosmosClient({ endpoint: endpoint.href, aadCredentials: new AzureCliCredential(), consistencyLevel: 'Session' })
const a = createClient(), b = createClient()
const first = a.database(REHEARSAL_DB).container('cups')
const second = b.database(REHEARSAL_DB).container('cups')
const cupId = 'rehearsal:' + randomUUID()
const row = (id, fields = {}) => ({ id, cupId, kind: 'cutover-rehearsal', ttl: 3600, ...fields })
const create = resourceBody => ({ operationType: 'Create', resourceBody })
const replace = (id, ifMatch, resourceBody) => ({ operationType: 'Replace', id, ifMatch, resourceBody })
const statuses = result => result.result?.map(item => item.statusCode) ?? []
function successful(result, count) {
  const codes = statuses(result)
  assert.equal(codes.length, count)
  assert.ok(codes.every(code => code >= 200 && code < 300), JSON.stringify(codes))
}
async function conflict(operation) {
  try {
    const result = await operation()
    assert.ok(statuses(result).some(code => code === 409 || code === 412), JSON.stringify(statuses(result)))
  } catch (error) {
    if (![409, 412].includes(Number(error.statusCode ?? error.code))) throw error
  }
}
async function verifyContainer(container) {
  const { resource } = await container.read()
  assert.deepEqual(resource?.partitionKey?.paths, ['/cupId'])
}
async function observe(container, id, sessionToken) {
  const result = await container.item(id, cupId).read(sessionToken ? { sessionToken } : undefined)
  assert.ok(result.resource?._etag)
  assert.ok(result.headers['x-ms-session-token'])
  return result
}
async function verifyBatchAndSession() {
  successful(await first.items.batch([create(row('gate', { generation: 0 })), create(row('lock'))], cupId), 2)
  const initial = await observe(first, 'gate')
  await conflict(() => second.items.batch([create(row('lock'))], cupId))
  const old = initial.resource._etag
  successful(await first.items.batch([replace('gate', old, row('gate', { generation: 1 })), create(row('proof'))], cupId), 2)
  const fresh = await observe(first, 'gate')
  const token = fresh.headers['x-ms-session-token']
  await conflict(() => second.items.batch([replace('gate', old, row('gate', { generation: 9 })), create(row('must-not-exist'))], cupId))
  const result = await second.items.query('SELECT VALUE c.id FROM c', { partitionKey: cupId, sessionToken: token }).fetchAll()
  assert.ok(result.resources.includes('proof'))
  assert.ok(!result.resources.includes('must-not-exist'))
  const observed = await observe(second, 'gate', token)
  assert.equal(observed.resource.generation, 1)
  return observed
}
async function verifyErasureFence(gate) {
  const stale = gate.resource._etag
  successful(await second.items.batch([replace('gate', stale, row('gate', { generation: 2, erased: true })), create(row('tombstone'))], cupId), 2)
  await conflict(() => first.items.batch([replace('gate', stale, row('gate', { generation: 3 })), create(row('late-grant'))], cupId))
  successful(await first.items.batch([create(row('reward-receipt'))], cupId), 1)
  await conflict(() => second.items.batch([create(row('reward-receipt'))], cupId))
  const fresh = await observe(first, 'gate')
  const result = await second.items.query('SELECT VALUE c.id FROM c', {
    partitionKey: cupId, sessionToken: fresh.headers['x-ms-session-token'],
  }).fetchAll()
  assert.ok(result.resources.includes('tombstone'))
  assert.ok(!result.resources.includes('late-grant'))
  assert.equal(result.resources.filter(id => id === 'reward-receipt').length, 1)
}
try {
  await verifyContainer(first)
  const observed = await verifyBatchAndSession()
  await verifyErasureFence(observed)
  const report = { accountEndpoint: endpoint.href, testedRevision: revision, validatedAt: Date.now(),
    storageChecks: CUP_CUTOVER_STORAGE_CHECKS }
  console.log(JSON.stringify(report, null, 2))
  if (record) {
    const production = a.database(PRODUCTION_DB).container('cups')
    await verifyContainer(production)
    const evidence = { ...report, id: CUP_CUTOVER_EVIDENCE_ID, kind: 'cup-cutover-evidence', schemaVersion: 1,
      cupId: cupPartitionId(FIRST_PARTITIONED_CUP_WEEK), ttl: -1,
      reportDigest: createHash('sha256').update(JSON.stringify(report)).digest('hex'),
      applicationRehearsalVerified: true, finalResetVerified: true }
    // Explicit operator action; create-only. Never overwrite prior evidence.
    const result = await production.items.create(evidence)
    assert.equal(result.statusCode, 201)
    console.log('Recorded permanent cutover evidence; publication still requires the exact certified draft and compatible release.')
  }
} finally {
  await cleanup()
}

// Scoped synthetic data only. TTL is a secondary cleanup safeguard.
async function cleanup() {
  const result = await first.items.query('SELECT VALUE c.id FROM c', { partitionKey: cupId }).fetchAll()
  for (const id of result.resources) await deleteSynthetic(id)
}
async function deleteSynthetic(id) {
  try { await first.item(id, cupId).delete() }
  catch (error) { if (Number(error.statusCode ?? error.code) !== 404) throw error }
}
