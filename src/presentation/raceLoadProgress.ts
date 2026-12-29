import { EventBus } from '@/application/eventBus'
import type { RaceSessionPort } from '@/application/race/raceSession'

class RaceLoadProgress {
  private readonly changes = new EventBus<number | undefined>()
  current: number | undefined

  report(fraction: number | undefined): void {
    if (this.current === fraction) return
    this.current = fraction
    this.changes.publish(fraction)
  }

  subscribe(listener: () => void): () => void {
    return this.changes.subscribe(listener)
  }
}

// The HUD can be remounted during a load. Keep presentation state outside
// simulation snapshots and isolate simultaneous game/preview sessions.
const loads = new WeakMap<RaceSessionPort, RaceLoadProgress>()

export function raceLoadProgress(session: RaceSessionPort): RaceLoadProgress {
  const current = loads.get(session)
  if (current) return current
  const progress = new RaceLoadProgress()
  loads.set(session, progress)
  return progress
}
