import type { CloudAccount } from './cloudProgressWire'

interface PendingRead {
  controller: AbortController
  result: Promise<CloudAccount>
  readers: number
}

/** Only overlapping reads share a transport. Each screen owns its cancellation. */
export class CloudInventoryReads {
  private pending: PendingRead | undefined

  constructor(private readonly fetchInventory: (signal: AbortSignal) => Promise<CloudAccount>) {}

  /** An earlier read can finish for its original callers, subject to the account's revision checks. */
  invalidate(): void { this.pending = undefined }

  private start(): PendingRead {
    const controller = new AbortController()
    const result = this.fetchInventory(controller.signal).finally(() => {
      if (this.pending?.controller === controller) this.invalidate()
    })
    return { controller, result, readers: 0 }
  }

  read(signal?: AbortSignal): Promise<CloudAccount> {
    signal?.throwIfAborted()
    this.pending ??= this.start()
    const pending = this.pending
    pending.readers++
    if (!signal) return pending.result
    return new Promise((resolve, reject) => {
      const cancel = () => {
        reject(signal.reason)
        if (--pending.readers !== 0) return
        if (this.pending === pending) this.invalidate()
        pending.controller.abort(signal.reason)
      }
      signal.addEventListener('abort', cancel, { once: true })
      if (signal.aborted) cancel()
      void pending.result.then(resolve, reject).finally(() => signal.removeEventListener('abort', cancel))
    })
  }
}
