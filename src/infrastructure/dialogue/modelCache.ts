export const MODEL_BYTES = 105_454_432

export const MODEL_URL = 'https://huggingface.co/bartowski/SmolLM2-135M-Instruct-GGUF/resolve/09816acd5d99df7be770d85ea30822623dab342c/SmolLM2-135M-Instruct-Q4_K_M.gguf'
const MODEL_SHA256 = '2e8040ceae7815abe0dcb3540b9995eaa1fa0d2ca9e797d0a635ae4433c68c2d'
const CACHE_NAME = 'wheeligans-dialogue-model'
const PERCENT = 100
const HEX_RADIX = 16
const HEX_BYTE_LENGTH = 2

type ReportProgress = (fraction: number) => void
let activeDownload: ModelDownload | undefined

export async function cachedModel(signal: AbortSignal): Promise<Blob | undefined> {
  signal.throwIfAborted()
  // Only this module writes to the revision-pinned entry, after verification.
  const response = await globalThis.caches?.match(MODEL_URL, { cacheName: CACHE_NAME })
  signal.throwIfAborted()
  if (!response?.ok) return undefined
  const model = await response.blob()
  signal.throwIfAborted()
  return model.size === MODEL_BYTES ? model : undefined
}

async function readModel(
  body: ReadableStream<Uint8Array>, report: ReportProgress, signal: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
  // Web Crypto digests contiguous bytes. Fill one bounded buffer as chunks arrive.
  const bytes = new Uint8Array(MODEL_BYTES)
  const reader = body.getReader()
  let received = 0
  let percent = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      signal.throwIfAborted()
      if (done) break
      if (received + value.byteLength > bytes.length) throw new Error('Model download exceeds the expected size.')
      bytes.set(value, received)
      received += value.byteLength
      const nextPercent = Math.min(PERCENT - 1, Math.floor(received / MODEL_BYTES * PERCENT))
      if (nextPercent <= percent) continue
      percent = nextPercent
      report(percent / PERCENT)
    }
  } catch (error) {
    // An errored stream may also reject cancellation. Preserve the download error.
    void reader.cancel(error).catch(() => console.warn('Model response stream could not be cancelled.'))
    throw error
  } finally {
    reader.releaseLock()
  }
  if (received !== bytes.length) throw new Error('Model download ended before the expected size.')
  return bytes
}

async function verifiedModel(report: ReportProgress, signal: AbortSignal): Promise<Blob> {
  const response = await fetch(MODEL_URL, { cache: 'no-store', credentials: 'omit', referrerPolicy: 'no-referrer', signal })
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => console.warn('Model response stream could not be cancelled.'))
    throw new Error(`Model download failed (HTTP ${response.status}).`)
  }
  const bytes = await readModel(response.body, report, signal)
  const digest = await crypto.subtle.digest('SHA-256', bytes)
  signal.throwIfAborted()
  const hash = Array.from(new Uint8Array(digest), byte => byte.toString(HEX_RADIX).padStart(HEX_BYTE_LENGTH, '0')).join('')
  if (hash !== MODEL_SHA256) throw new Error('Model download failed its integrity check.')
  return new Blob([bytes], { type: 'application/octet-stream' })
}

async function loadModel(report: ReportProgress, signal: AbortSignal): Promise<Blob> {
  const existing = await cachedModel(signal)
  if (existing) return existing
  if (!globalThis.caches || !globalThis.crypto?.subtle) throw new Error('Model downloads require secure browser storage.')
  const cache = await caches.open(CACHE_NAME)
  signal.throwIfAborted()
  const model = await verifiedModel(report, signal)
  signal.throwIfAborted()
  await cache.put(MODEL_URL, new Response(model))
  return model
}

class ModelDownload {
  private readonly controller = new AbortController()
  readonly signal = this.controller.signal
  private readonly subscribers = new Set<ReportProgress>()
  private fraction = 0
  private readonly model: Promise<Blob>
  readonly finished: Promise<void>

  constructor(finish: () => void) {
    const load = () => loadModel(this.report, this.signal)
    // The origin lock also prevents duplicate downloads from other tabs.
    this.model = globalThis.navigator?.locks?.request(CACHE_NAME, { signal: this.signal }, load) ?? load()
    this.finished = this.model.then(finish, finish)
  }

  private readonly report = (fraction: number) => {
    this.fraction = fraction
    for (const subscriber of this.subscribers) subscriber(fraction)
  }

  subscribe(progress: ReportProgress, signal: AbortSignal): Promise<Blob> {
    return new Promise((resolve, reject) => {
      const unsubscribe = () => {
        this.subscribers.delete(report)
        signal.removeEventListener('abort', abort)
      }
      const fail = (error: unknown) => {
        unsubscribe()
        reject(error)
        if (!this.subscribers.size) this.controller.abort(error)
      }
      const abort = () => fail(signal.reason)
      const report = (fraction: number) => {
        try { progress(fraction) }
        catch (error) { fail(error) }
      }
      this.subscribers.add(report)
      signal.addEventListener('abort', abort, { once: true })
      report(this.fraction)
      void this.model.then(model => {
        if (signal.aborted) return
        report(1)
        unsubscribe()
        resolve(model)
      }, fail)
    })
  }
}

export async function downloadModel(progress: ReportProgress, signal: AbortSignal): Promise<Blob> {
  signal.throwIfAborted()
  while (activeDownload?.signal.aborted) await activeDownload.finished
  signal.throwIfAborted()
  activeDownload ??= new ModelDownload(() => { activeDownload = undefined })
  return activeDownload.subscribe(progress, signal)
}
