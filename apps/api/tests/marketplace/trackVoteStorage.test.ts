import { CosmosClient, type CosmosClientOptions } from '@azure/cosmos'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'
import { requireFixture } from '../../../../tests/fixtures/requireFixture.js'
import { cosmosContainer } from '../../src/infrastructure/cloudCosmos.js'
import { cosmosTrackMarketplace, erasePublicTrackVote, publicTrackId, publicTrackVoteId,
  TrackMarketplace, type PublicTrackMetadata } from '../../src/marketplace/trackMarketplace.js'
import { digest } from '../../src/tracks/trackBackup.js'

vi.mock('../../src/infrastructure/cloudCosmos.js', () => ({ cosmosContainer: vi.fn() }))
afterEach(() => vi.clearAllMocks())

const config = { cosmosEndpoint: 'https://example.com/', databaseId: 'marketplace', googleClientId: 'test' }
const owner = 'owner'
const voter = 'voter'
const trackId = publicTrackId(owner, 'local')
const voteId = publicTrackVoteId(voter)
const published: PublicTrackMetadata & { _etag: string } = {
  id: 'published', trackId, userId: owner, localTrackId: 'local', kind: 'public-track', revision: digest('signed payload'),
  name: 'Harbor', author: 'Creator', authorVerified: true, publishedAt: 1, _etag: 'publication-etag',
}

type SendRequest = NonNullable<CosmosClientOptions['httpClient']>['sendRequest']
type Request = Parameters<SendRequest>[0]
const queryPlanHeader = 'x-ms-cosmos-is-query-plan-request'

function reply(request: Request, status: number, body: unknown) {
  return { request, status, bodyAsText: JSON.stringify(body), headers: request.headers }
}

function parseBody(request: Request): unknown {
  if (typeof request.body !== 'string') throw new Error('Expected a serialized Cosmos request.')
  return JSON.parse(request.body)
}

function voteTransport({ receipts, publications, batches }: {
  receipts: Array<Record<string, unknown> | undefined>
  publications: Array<PublicTrackMetadata | undefined>
  batches: number[][]
}) {
  const sendRequest = vi.fn<SendRequest>(async request => {
    if (request.headers.has(queryPlanHeader)) return reply(request, 200, {})
    if (request.headers.has('x-ms-cosmos-is-batch-request')) {
      const statuses = requireFixture(batches.shift())
      return reply(request, 207, statuses.map(statusCode => ({ statusCode })))
    }
    if (request.headers.has('x-ms-documentdb-isquery')) {
      const row = publications.shift()
      return reply(request, 200, { Documents: row ? [row] : [] })
    }
    if (request.method === 'GET' && request.url.endsWith(`/docs/${voteId}`)) {
      const receipt = receipts.shift()
      return receipt ? reply(request, 200, receipt) : reply(request, 404, { message: 'Missing receipt.' })
    }
    throw new Error(`Unexpected Cosmos request ${request.method} ${request.url}`)
  })
  const client = new CosmosClient({ endpoint: config.cosmosEndpoint, key: 'dGVzdA==', httpClient: { sendRequest },
    connectionPolicy: { enableEndpointDiscovery: false } })
  onTestFinished(() => client.dispose())
  const container = client.database(config.databaseId).container('tracks')
  vi.mocked(cosmosContainer).mockReturnValue(container)
  return { container, requests: () => sendRequest.mock.calls.flatMap(([request]) => request.headers.has(queryPlanHeader) ? [] : [request]) }
}

function expectVotePatch(request: Request, etag: string, score: number, voteEpoch: string) {
  expect(request.headers.get('x-ms-documentdb-partitionkey')).toBe(JSON.stringify([trackId]))
  expect(request.headers.get('x-ms-cosmos-batch-atomic')).toBe('true')
  expect(request.headers.get('prefer')).toBe('return=minimal')
  expect(parseBody(request)).toEqual([expect.anything(), {
    operationType: 'Patch', id: 'published', ifMatch: etag, resourceBody: { operations: [
      { op: 'set', path: '/score', value: score },
      { op: 'set', path: '/voteEpoch', value: voteEpoch },
    ] },
  }])
  expect(request.body).not.toContain('payload')
}

it('projects only publication metadata and atomically patches a legacy score after an ETag retry', async () => {
  const { requests } = voteTransport({
    receipts: [undefined, undefined], publications: [published, { ...published, score: 3, _etag: 'raced-etag' }],
    batches: [[424, 412], [201, 200]],
  })
  const marketplace = new TrackMarketplace(cosmosTrackMarketplace(config), undefined,
    { blocked: async () => [], suspended: async () => false, suspendedAmong: async () => new Set(),
      setBlock: vi.fn(), report: vi.fn() })
  await expect(marketplace.vote(voter, trackId, published.revision, 1)).resolves.toMatchObject({ score: 4, myVote: 1, trackId })
  const [receipt, publication, firstBatch, retryReceipt, retryPublication, retryBatch] = requests()
  expect(requests()).toHaveLength(6)
  expect(receipt?.url).toBe(retryReceipt?.url)
  for (const query of [publication, retryPublication]) {
    const request = requireFixture(query)
    expect(request.headers.get('x-ms-documentdb-partitionkey')).toBe(JSON.stringify([trackId]))
    expect(parseBody(request)).toMatchObject({ query: expect.stringMatching(/^SELECT c\.id,.*WHERE .*c\.id = @id/) })
    expect(request.body).not.toContain('payload')
  }
  expect(publication?.body).toContain('c._etag')
  expectVotePatch(requireFixture(firstBatch), published._etag, 1, trackId)
  expectVotePatch(requireFixture(retryBatch), 'raced-etag', 4, trackId)
  expect(parseBody(requireFixture(retryBatch))).toMatchObject([{
    operationType: 'Create', resourceBody: { id: voteId, trackId, userId: voter, epoch: trackId, value: 1 },
  }, expect.anything()])
})

it.each([
  { changed: { ...published, revision: digest('republished'), _etag: 'new-etag' }, status: 409 },
  { changed: { ...published, moderated: true, _etag: 'new-etag' }, status: 404 },
])('revalidates the publication after a concurrent update and returns $status without another write', async ({ changed, status }) => {
  const { requests } = voteTransport({
    receipts: [undefined, undefined], publications: [published, changed], batches: [[424, 412]],
  })
  const marketplace = new TrackMarketplace(cosmosTrackMarketplace(config))
  await expect(marketplace.vote(voter, trackId, published.revision, 1)).rejects.toMatchObject({ status })
  expect(requests().filter(request => request.headers.has('x-ms-cosmos-is-batch-request'))).toHaveLength(1)
})

it.each([
  { publication: { ...published, score: 3, voteEpoch: 'active', moderated: true }, receiptEpoch: 'active' },
  { publication: { ...published, score: 3, voteEpoch: 'active' }, receiptEpoch: 'inactive' },
  { publication: undefined, receiptEpoch: 'orphaned' },
])('erases the $receiptEpoch vote receipt and updates the score only for an active publication', async ({ publication, receiptEpoch }) => {
  const active = receiptEpoch === 'active'
  const { container, requests } = voteTransport({
    receipts: [{ id: voteId, trackId, userId: voter, kind: 'public-track-vote', value: -1, epoch: receiptEpoch, _etag: 'vote-etag' }],
    publications: [publication], batches: [active ? [204, 200] : [204]],
  })
  await erasePublicTrackVote(container, voter, trackId)
  const batch = requireFixture(requests()[2])
  const deletion = { operationType: 'Delete', id: voteId, ifMatch: 'vote-etag' }
  if (active) expectVotePatch(batch, published._etag, 4, receiptEpoch)
  expect(parseBody(batch)).toEqual(active ? [deletion, expect.anything()] : [deletion])
})
