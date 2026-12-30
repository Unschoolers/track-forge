import { ArcadePanel } from '@/ui/playground/arcadePanel'
import { starterLevel } from '@/domain/playground/levels'
import type { ArcadeCard } from '@/domain/playground/arcade'
import { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { noop, onDispose } from './fixtures'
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
  const panel = new ArcadePanel({
    active: () => true, ranked: () => true,
    catalog: async () => live,
    course: async item => starterLevel(item.kind, 'cityscape'),
    board: async item => ({ revision: item.revision, entries: [] }),
    stage: unavailable, submit: unavailable,
  }, live)
  const view = panel.show({ type: 'arcade', card }, { dispatch: noop }, new TrackGeometryService(), noop)
  return onDispose(view.element, view.dispose)
}
