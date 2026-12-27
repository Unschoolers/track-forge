import { describe, expect, it, vi } from 'vitest'
import { MAX_LAYERED_RIG_BYTES } from '@/presentation/racerMotion/layeredRigFormat'
import { createRacerRigCloudClient, type RacerRigCloudMetadata } from '@/ui/admin/contentStudio/racerRigCloudClient'

const key = 'src/assets/avatars/s1-red-legendary.webp'
const sourceSha256 = 'a'.repeat(64)
const olderRevision = 'b'.repeat(64)
const updatedAt = 1_765_000_000_000
const bytes = Uint8Array.from([0, 255, 24, 4, 6])
const digest = async (value: Uint8Array<ArrayBuffer>) => Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', value)), byte => byte.toString(16).padStart(2, '0')).join('')
const draft = async (value = bytes): Promise<RacerRigCloudMetadata> => ({ key, sourceSha256, revision: await digest(value), state: 'draft', updatedAt })
const publication = async (value = bytes): Promise<RacerRigCloudMetadata> => {
  const record = await draft(value)
  return { ...record, state: 'published', publishedRevision: record.revision }
}
const archive = 'AP8YBAY='

describe('racer rig cloud client', () => {
  it('lists publication and newer draft metadata without downloading archives', async () => {
    const record = await publication()
    const next = { ...await draft(), sourceSha256: olderRevision, publishedRevision: 'c'.repeat(64) }
    const request = vi.fn(async () => ({ records: [record, next] }))
    const client = createRacerRigCloudClient(request)
    const missing = 'src/assets/avatars/s1-blue-legendary.webp'
    expect(await client.status([key, missing])).toEqual([record, next])
    expect(request).toHaveBeenCalledExactlyOnceWith({ action: 'status', keys: [key, missing] }, 'racer-rigs')
  })

  it('only requests bounded unique artwork key batches and returns an empty list for absence', async () => {
    const keys = Array.from({ length: 130 }, (_, index) => `upload:racer-card:driver-${index}@${sourceSha256}`)
    const request = vi.fn(async () => ({ records: [] }))
    const client = createRacerRigCloudClient(request)
    expect(await client.status([])).toEqual([])
    expect(request).not.toHaveBeenCalled()
    expect(await client.status(keys)).toEqual([])
    expect(request.mock.calls).toEqual([
      [{ action: 'status', keys: keys.slice(0, 64) }, 'racer-rigs'],
      [{ action: 'status', keys: keys.slice(64, 128) }, 'racer-rigs'],
      [{ action: 'status', keys: keys.slice(128) }, 'racer-rigs'],
    ])
  })

  it('rejects invalid or duplicate artwork keys before requesting status', async () => {
    const request = vi.fn(async () => ({ records: [] }))
    const client = createRacerRigCloudClient(request)
    await expect(client.status([key, key])).rejects.toThrow('status keys')
    await expect(client.status([key, 'not-an-artwork-key'])).rejects.toThrow('status keys')
    expect(request).not.toHaveBeenCalled()
  })

  it('rejects malformed, duplicate or unrelated rig metadata instead of treating it as absent', async () => {
    const record = await publication()
    const request = vi.fn<(body?: Record<string, unknown>, route?: string) => Promise<unknown>>()
    const client = createRacerRigCloudClient(request)
    request.mockResolvedValueOnce({ records: null })
    await expect(client.status([key])).rejects.toThrow('status response')
    request.mockResolvedValueOnce({ records: [record, record] })
    await expect(client.status([key])).rejects.toThrow('Duplicate rig status')
    request.mockResolvedValueOnce({ records: [record, { ...record, key: 'src/assets/avatars/s1-blue-legendary.webp' }] })
    await expect(client.status([key])).rejects.toThrow('artwork identity')
    request.mockResolvedValueOnce({ records: [{ ...record, sourceSha256: 'invalid' }] })
    await expect(client.status([key])).rejects.toThrow('artwork identity')
    request.mockResolvedValueOnce({ records: [{ ...record, state: 'draft' }] })
    await expect(client.status([key])).rejects.toThrow('published rig revision')
    request.mockResolvedValueOnce({ records: [{ ...record, archive }] })
    await expect(client.status([key])).rejects.toThrow('Unexpected rig archive')
    request.mockResolvedValueOnce({ records: Array.from({ length: 257 }, () => record) })
    await expect(client.status([key])).rejects.toThrow('status response')
  })

  it('propagates status request failures', async () => {
    const client = createRacerRigCloudClient(vi.fn().mockRejectedValue(new Error('Offline')))
    await expect(client.status([key])).rejects.toThrow('Offline')
  })

  it('requests an exact artwork identity and returns undefined only for a missing record', async () => {
    const request = vi.fn(async () => ({ record: null }))
    expect(await createRacerRigCloudClient(request).read(key, sourceSha256)).toBeUndefined()
    expect(request).toHaveBeenCalledWith({ action: 'read', key, sourceSha256 }, 'racer-rigs')
    request.mockResolvedValueOnce({ record: null })
    await expect(createRacerRigCloudClient(request).read(key, 'not-a-digest')).rejects.toThrow('identity')
    expect(request).toHaveBeenCalledTimes(1)
  })

  it('publishes and reads an exact binary archive across chunk boundaries', async () => {
    const large = Uint8Array.from({ length: 80_001 }, (_, i) => i % 251)
    const record = await publication(large)
    const request = vi.fn<(body?: Record<string, unknown>, route?: string) => Promise<unknown>>()
      .mockResolvedValueOnce({ record })
    const client = createRacerRigCloudClient(request)
    expect(await client.publish(key, sourceSha256, large, olderRevision)).toEqual(record)
    const body = request.mock.calls[0]?.[0]
    expect(body).toMatchObject({ action: 'publish', key, sourceSha256, expectedRevision: olderRevision })
    const encoded = body?.archive
    if (typeof encoded !== 'string') throw new Error('Missing encoded archive.')
    expect(Uint8Array.from(atob(encoded), char => char.charCodeAt(0))).toEqual(large)
    request.mockResolvedValueOnce({ record: { ...record, archive: encoded } })
    const loaded = await client.read(key, sourceSha256)
    expect(loaded).toEqual({ ...record, bytes: large })
  })

  it('publishes a new archive with no expected revision in one request', async () => {
    const record = await publication()
    const request = vi.fn(async () => ({ record }))
    expect(await createRacerRigCloudClient(request).publish(key, sourceSha256, bytes, null)).toEqual(record)
    expect(request).toHaveBeenCalledExactlyOnceWith({ action: 'publish', key, sourceSha256, archive, expectedRevision: null }, 'racer-rigs')
  })

  it('rejects a draft response to an archive publication request', async () => {
    const record = await draft()
    const client = createRacerRigCloudClient(async () => ({ record }))
    await expect(client.publish(key, sourceSha256, bytes, record.revision)).rejects.toThrow('confirm rig publication')
  })

  it('preserves prior published identity on a newer draft', async () => {
    const record = { ...await draft(), publishedRevision: olderRevision }
    const client = createRacerRigCloudClient(vi.fn(async () => ({ record: { ...record, archive } })))
    expect(await client.read(key, sourceSha256)).toEqual({ ...record, bytes })
  })

  it('rejects corrupt archives, malformed metadata and a response for a different artwork', async () => {
    const record = await draft()
    const request = vi.fn<(body?: Record<string, unknown>, route?: string) => Promise<unknown>>()
    const client = createRacerRigCloudClient(request)
    request.mockResolvedValueOnce({ record: { ...record, archive: 'AAAA' } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('revision')
    request.mockResolvedValueOnce({ record: { ...record, archive: 'AA A' } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('encoding')
    request.mockResolvedValueOnce({ record: { ...record, key: 'other', archive } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('identity')
    request.mockResolvedValueOnce({ record: { ...record, sourceSha256: olderRevision, archive } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('identity')
    request.mockResolvedValueOnce({ record: { ...record, updatedAt: NaN, archive } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('state')
    request.mockResolvedValueOnce({ record: { ...record, state: 'published', archive } })
    await expect(client.read(key, sourceSha256)).rejects.toThrow('published rig revision')
  })

  it('rejects an absent record or the wrong revision on successful write responses', async () => {
    const record = await draft()
    const request = vi.fn<(body?: Record<string, unknown>, route?: string) => Promise<unknown>>()
      .mockResolvedValueOnce({ record: null }).mockResolvedValueOnce({ record: { ...record, revision: olderRevision } })
    const client = createRacerRigCloudClient(request)
    await expect(client.publish(key, sourceSha256, bytes, null)).rejects.toThrow('Missing saved rig')
    await expect(client.publish(key, sourceSha256, bytes, null)).rejects.toThrow('Unexpected rig revision')
  })

  it('rejects oversized, empty and invalid-revision writes before sending', async () => {
    const request = vi.fn(async () => ({ record: null }))
    const client = createRacerRigCloudClient(request)
    await expect(client.publish(key, sourceSha256, new Uint8Array(MAX_LAYERED_RIG_BYTES + 1), null)).rejects.toThrow('32 MiB')
    await expect(client.publish(key, sourceSha256, new Uint8Array(), null)).rejects.toThrow('1 byte')
    await expect(client.publish(key, sourceSha256, bytes, 'invalid')).rejects.toThrow('revision')
    expect(request).not.toHaveBeenCalled()
  })
})
