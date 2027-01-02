type Stage = 'auth' | 'ledger' | 'authorize' | 'slot' | 'claim' | 'verify' | 'save'

/** Request-local timing only. A slot spans the conditional claim and verification.
 * Calls retried after a conflicting ETag contribute to the same stage. */
export class RankedProofTiming {
  private readonly durations = new Map<Stage, number>()

  async measure<T>(stage: Stage, operation: () => Promise<T>): Promise<T> {
    const start = performance.now()
    try { return await operation() }
    finally { this.durations.set(stage, (this.durations.get(stage) ?? 0) + (performance.now() - start)) }
  }

  headers(origin?: string) {
    return {
      'Server-Timing': [...this.durations].map(([stage, duration]) => `ranked-${stage};dur=${Math.round(duration)}`).join(', '),
      ...(origin ? { 'Access-Control-Expose-Headers': 'Server-Timing' } : {}),
    }
  }
}
