import { expect, it } from 'vitest'
import type { CloudAccountRequest } from '@/application/progression/cloudAccountAccess'
import { CloudStorageClient } from '@/application/progression/cloudStorageClient'

it('negotiates Drift track sync and sends writes in a shape rejected by earlier servers', async () => {
  const driftItem = { id: 'a'.repeat(64), hash: 'b'.repeat(64), key: 'drift', createdAt: 1, drift: true }
  const requests: { query: URLSearchParams; body: BodyInit | null | undefined }[] = []
  const request: CloudAccountRequest = async (path, init, decode) => {
    requests.push({ query: new URLSearchParams(path.split('?')[1]), body: init.body })
    const response = init.method === 'POST' ? driftItem : { items: [driftItem], driftTrackSync: 1 }
    return decode(Response.json(response), 'owner')
  }
  const cloud = new CloudStorageClient(request, () => true, () => true)
  await expect(cloud.listPersonal('track')).resolves.toEqual({ items: [driftItem], driftTrackSync: 1 })
  await cloud.uploadPersonal('track', 'drift', '{"drift":{}}', undefined, { baseHash: null, drift: true })
  await cloud.uploadPersonal('track', 'race', '{}', undefined, null)
  expect(requests.every(({ query }) => query.get('driftTrackSync') === '1')).toBe(true)
  expect(requests.map(({ body }) => typeof body === 'string' ? JSON.parse(body) : body)).toEqual([
    undefined,
    { key: 'drift', driftContent: '{"drift":{}}', baseHash: null },
    { key: 'race', content: '{}', baseHash: null },
  ])
})
