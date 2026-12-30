import { ArcadePanel } from '@/ui/playground/arcadePanel'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeCard } from '@/domain/playground/arcade'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { playerTuningForBuild } from '@/domain/race/playerTuning'
import { menuState, noop, onDispose } from './fixtures'
import { unavailable } from './cloudFixture'

/** Isolated, read-only preview. There is no verifier or database connection. */
export function arcadePreview() {
  const live: ArcadeCard[] = [
    { name: 'Fuse Alley', kind: 'time-bomb', revision: 'first' },
    { name: 'Gold Coast', kind: 'coin-rush', revision: 'second' },
    { name: 'Skyline Ramp', kind: 'precision-jump', revision: 'third' },
  ]
  const card = live[1]
  if (!card) throw new Error('Missing Arcade preview course.')
  const playerTuning = playerTuningForBuild('red', { speed: 6, acceleration: 4, handling: 5, braking: 5, offroad: 5 })
  const best = { car: 'red' as const, count: 7, timeMs: 12789, distance: 0, ...(playerTuning ? { playerTuning } : {}) }
  const panel = new ArcadePanel({
    active: () => true, ranked: () => true,
    catalog: async () => live,
    course: async item => starterLevel(item.kind, 'cityscape'),
    board: async item => ({ revision: item.revision, best, entries: [
      { name: 'Mika', mine: false, car: 'green', count: 8, timeMs: 15201, distance: 0 },
      { ...best, name: 'JulienQC', mine: true },
    ] }),
    publishedDrafts: unavailable, stage: unavailable, submit: unavailable,
  }, live)
  const view = panel.show({ type: 'arcade', card }, { dispatch: noop, snapshot: menuState }, new TrackGeometryService(), noop)
  return onDispose(view.element, view.dispose)
}
