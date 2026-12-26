import { afterEach, describe, expect, it, vi } from 'vitest'
import { cachedModel, downloadModel, MODEL_BYTES } from '@/infrastructure/dialogue/modelCache'

const EXPECTED_SHA256 = '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d'

function signal() { return new AbortController().signal }

function latch() {
  let done: (() => void) | undefined
  const waiting = new Promise<void>(resolve => { done = resolve })
  return { waiting, release: () => done?.() }
}

function modelCache(beforePut?: () => Promise<void>) {
  let saved: Blob | undefined
  const match = vi.fn(async () => {
    const model = saved
    return model && { ok: true, blob: async () => model }
  })
  const put = vi.fn(async (_url: string, response: Response) => {
    await beforePut?.()
    saved = await response.blob()
  })
  vi.stubGlobal('caches', { match, open: async () => ({ put }) })
  const fetch = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetch)
  return { fetch, put, seed: (blob: Blob) => { saved = blob } }
}

function responseOfSize(size: number): Response {
  const chunk = new Uint8Array(2 * 1024 * 1024).fill(0x47)
  let remaining = size
  return new Response(new ReadableStream<Uint8Array>({
    pull(controller) {
      if (remaining === 0) { controller.close(); return }
      const next = chunk.subarray(0, Math.min(remaining, chunk.length))
      remaining -= next.length
      controller.enqueue(next)
    },
  }))
}

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

describe('racer dialogue model cache', () => {
  it('checks offline storage without fetching and ignores an incomplete entry', async () => {
    const cache = modelCache()
    expect(await cachedModel(signal())).toBeUndefined()
    cache.seed(new Blob(['partial']))
    expect(await cachedModel(signal())).toBeUndefined()
    expect(cache.fetch).not.toHaveBeenCalled()
  })

  it('publishes progress through verified persistence, then reuses the model after reload', async () => {
    const writing = latch()
    const allowWrite = latch()
    const cache = modelCache(async () => { writing.release(); await allowWrite.waiting })
    const digest = Uint8Array.from(EXPECTED_SHA256.match(/../g) ?? [], hex => Number.parseInt(hex, 16))
    const verify = vi.spyOn(crypto.subtle, 'digest').mockResolvedValue(digest.buffer)
    cache.fetch.mockResolvedValueOnce(responseOfSize(MODEL_BYTES))
    const progress = vi.fn<(fraction: number) => void>()
    const pending = downloadModel(progress, signal())
    await writing.waiting

    expect(verify.mock.calls[0]?.[0]).toBe('SHA-256')
    expect(verify.mock.calls[0]?.[1].byteLength).toBe(MODEL_BYTES)
    verify.mockClear()
    expect(progress.mock.calls[0]).toEqual([0])
    expect(progress.mock.lastCall).toEqual([0.99])
    expect(await cachedModel(signal())).toBeUndefined()

    vi.resetModules()
    const reloaded = await import('@/infrastructure/dialogue/modelCache')
    const anotherTab = reloaded.downloadModel(() => undefined, signal())
    allowWrite.release()
    const [original, shared] = await Promise.all([pending, anotherTab])
    const offline = await reloaded.cachedModel(signal())

    expect(progress.mock.lastCall).toEqual([1])
    expect(original.size).toBe(MODEL_BYTES)
    expect(shared.size).toBe(MODEL_BYTES)
    expect(offline?.size).toBe(MODEL_BYTES)
    expect(await offline?.slice(0, 3).text()).toBe('GGG')
    expect(cache.fetch).toHaveBeenCalledTimes(1)
    expect(cache.put).toHaveBeenCalledTimes(1)
  })

  it.each([
    [1, 'ended before the expected size'],
    [MODEL_BYTES + 1, 'exceeds the expected size'],
    [MODEL_BYTES, 'failed its integrity check'],
  ])('rejects an unverified %d-byte response without writing to storage', async (size, message) => {
    const cache = modelCache()
    cache.fetch.mockResolvedValueOnce(responseOfSize(size))

    await expect(downloadModel(() => undefined, signal())).rejects.toThrow(message)
    expect(cache.put).not.toHaveBeenCalled()
    expect(await cachedModel(signal())).toBeUndefined()
  })

  it('shares a fetch between callers and lets one caller cancel independently', async () => {
    const cache = modelCache()
    const started = latch()
    const allowFetch = latch()
    cache.fetch.mockImplementationOnce(async (_url, options) => {
      started.release()
      await allowFetch.waiting
      options?.signal?.throwIfAborted()
      return new Response(null, { status: 503 })
    })

    const first = new AbortController()
    const cancelled = downloadModel(() => undefined, first.signal)
    const surviving = downloadModel(() => undefined, signal())
    await started.waiting
    first.abort()
    allowFetch.release()

    await expect(cancelled).rejects.toMatchObject({ name: 'AbortError' })
    await expect(surviving).rejects.toThrow('HTTP 503')
    expect(cache.fetch).toHaveBeenCalledTimes(1)
    expect(cache.put).not.toHaveBeenCalled()
  })

  it('aborts an abandoned fetch and allows a fresh attempt', async () => {
    const cache = modelCache()
    const started = latch()
    cache.fetch.mockImplementationOnce(async (_url, options) => {
      started.release()
      return new Promise<Response>((_resolve, reject) => {
        options?.signal?.addEventListener('abort', () => reject(options.signal?.reason), { once: true })
      })
    }).mockResolvedValueOnce(new Response(null, { status: 503 }))

    const first = new AbortController()
    const abandoned = downloadModel(() => undefined, first.signal)
    await started.waiting
    first.abort()
    const retry = downloadModel(() => undefined, signal())

    await expect(abandoned).rejects.toMatchObject({ name: 'AbortError' })
    await expect(retry).rejects.toThrow('HTTP 503')
    expect(cache.fetch).toHaveBeenCalledTimes(2)
    expect(cache.put).not.toHaveBeenCalled()
  })
})
