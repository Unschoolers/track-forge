export type ProbeResult =
  | { readonly status: 'healthy'; readonly checkedAt: number }
  | { readonly status: 'unavailable'; readonly checkedAt: number; readonly reason: 'probe-failed' | 'deadline' | 'probe-busy' }

const PROBE_TIMEOUT_MS = 5_000

/** Bound response latency and concurrent reads even if the SDK is still retrying. */
export function createMetadataProbe(read: () => Promise<void>, timeoutMs = PROBE_TIMEOUT_MS) {
  let pending = false
  return async (reportFailure?: (error: unknown) => void): Promise<ProbeResult> => {
    if (pending) return { status: 'unavailable', checkedAt: Date.now(), reason: 'probe-busy' }
    pending = true
    let timeout: ReturnType<typeof setTimeout> | undefined
    const readResult = async (): Promise<ProbeResult> => {
      try {
        await read()
        return { status: 'healthy', checkedAt: Date.now() }
      } finally {
        pending = false
      }
    }
    const deadline = new Promise<ProbeResult>(resolve => {
      timeout = setTimeout(() => resolve({ status: 'unavailable', checkedAt: Date.now(), reason: 'deadline' }), timeoutMs)
    })
    try {
      return await Promise.race([readResult(), deadline])
    } catch (error) {
      // Report only a failure that wins the race, while its invocation is still active.
      reportFailure?.(error)
      return { status: 'unavailable', checkedAt: Date.now(), reason: 'probe-failed' }
    } finally {
      clearTimeout(timeout)
    }
  }
}

export function operationsHealth(cosmos: ProbeResult) {
  return {
    schemaVersion: 1,
    checkedAt: Date.now(),
    api: { status: 'reachable', source: 'authenticated-request' },
    cosmos: { ...cosmos, source: 'players-container-metadata' },
    telemetry: { status: 'unavailable', reason: 'dependency-telemetry-not-observed' },
  } as const
}
