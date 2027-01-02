import { CosmosClient, type CosmosClientOptions } from '@azure/cosmos'
import { expect, it, vi } from 'vitest'
import { cosmosMetricsPlugins, measureCosmos } from '../../src/infrastructure/cosmosMetrics.js'
import { withCosmosRetry } from '../../src/infrastructure/cosmosErrors.js'

/** Exercise the installed SDK's real pipeline and retry policy without a network connection. */
function fixture(responses: { status: number; charge?: string; wait?: () => Promise<void> }[]) {
  const httpClient: CosmosClientOptions['httpClient'] = {
    async sendRequest(request) {
      const response = responses.shift()
      if (!response) throw new Error('Unexpected request.')
      await response.wait?.()
      const headers = request.headers
      headers.set('x-ms-retry-after-ms', '1')
      if (response.charge) headers.set('x-ms-request-charge', response.charge)
      return { request, headers, status: response.status, bodyAsText: '{"id":"private-id","message":"private-message"}' }
    },
  }
  const options = { endpoint: 'https://fixture.documents.azure.com', key: 'fixture', connectionPolicy: { enableEndpointDiscovery: false },
    plugins: cosmosMetricsPlugins, httpClient }
  const client = new CosmosClient(options)
  const item = client.database('test').container('records').item('private-id', 'private-partition')
  return { client, read: () => item.read() }
}

function aggregate(line: string) {
  expect(line.startsWith('TF_COSMOS_V1 ')).toBe(true)
  expect(line).not.toMatch(/private|authorization|fixture/i)
  return JSON.parse(line.slice('TF_COSMOS_V1 '.length))
}

it('isolates overlapping invocations and reports the RU of failed and retried attempts exactly once', async () => {
  const slow = fixture([{ status: 429, charge: '0.25' }, { status: 200, charge: '1.5' }])
  const other = fixture([{ status: 200, charge: '3' }])
  const logs: string[] = []
  const context = { log: (line: string) => logs.push(line) }
  try {
    const [read] = await Promise.all([
      measureCosmos('/api/trackforge/test/{id}', context, slow.read),
      measureCosmos('someTimer', context, other.read),
    ])
    expect(read.resource?.id).toBe('private-id')
    expect(logs.map(aggregate)).toEqual(expect.arrayContaining([
      { operation: '/api/trackforge/test/{id}', requests: 2, sdkRetries: 1, applicationRetries: 0, throttles: 1,
        requestCharge: 1.75, missingCharges: 0, durationMs: expect.any(Number) },
      { operation: 'someTimer', requests: 1, sdkRetries: 0, applicationRetries: 0, throttles: 0,
        requestCharge: 3, missingCharges: 0, durationMs: expect.any(Number) },
    ]))
    expect(logs).toHaveLength(2)
  } finally { slow.client.dispose(); other.client.dispose() }
})

it('distinguishes application retries and unknown charges while preserving the original error', async () => {
  const { client, read } = fixture([{ status: 200 }, { status: 200, charge: 'invalid' }])
  const log = vi.fn<(line: string) => void>()
  const failure = new Error('private failure')
  try {
    let first = true
    const measured = measureCosmos('timer', { log }, () => withCosmosRetry(async () => {
      await read()
      if (!first) throw failure
      first = false
      throw Object.assign(new Error('throttle'), { statusCode: 429, retryAfterInMs: 0 })
    }))
    await expect(measured).rejects.toBe(failure)
    expect(log.mock.calls.map(([line]) => aggregate(line))).toEqual([expect.objectContaining({
      requests: 2, sdkRetries: 0, applicationRetries: 1, missingCharges: 2, requestCharge: 0,
    })])
  } finally { client.dispose() }
})

it('skips requests without database work and never replaces a successful result if logging fails', async () => {
  const log = vi.fn(() => { throw new Error('logger failed') })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const { client, read } = fixture([{ status: 200, charge: '1' }])
  try {
    await expect(measureCosmos('empty', { log }, () => 'ok')).resolves.toBe('ok')
    expect(log).not.toHaveBeenCalled()
    await expect(measureCosmos('read', { log }, read)).resolves.toMatchObject({ resource: { id: 'private-id' } })
    expect(warn).toHaveBeenCalledWith('Could not log Cosmos invocation metrics.')
  } finally { client.dispose(); warn.mockRestore() }
})

it('marks unfinished charges as unknown when another operation fails first', async () => {
  const started = Promise.withResolvers<void>()
  const finish = Promise.withResolvers<void>()
  const { client, read } = fixture([{ status: 200, charge: '2', wait: () => { started.resolve(); return finish.promise } }])
  const logs: string[] = []
  let sibling: Promise<unknown> | undefined
  try {
    await expect(measureCosmos('timer', { log: (line: string) => logs.push(line) }, async () => {
      sibling = read()
      await started.promise
      throw new Error('First operation failed')
    })).rejects.toThrow('First operation failed')
    expect(logs.map(aggregate)).toEqual([expect.objectContaining({ requests: 1, missingCharges: 1, requestCharge: 0 })])
  } finally {
    finish.resolve()
    await sibling
    client.dispose()
  }
})
