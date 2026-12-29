import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { LEGACY_ZONE_CELLS, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Track } from '@/domain/model'
import { prepareSceneryZones, type PreparedSceneryZones } from '@/presentation/environments/zonePresentation'
import { SceneryZoneRenderer, type ZoneScene } from './sceneryZoneRenderer'
import { zoneRaceCoverage } from './sceneryZoneRaceCoverage'

interface RaceZoneSource {
  readonly track: Track
  readonly geometry: TrackGeometry
  readonly night: boolean
  readonly animate: boolean
}

interface ZoneBake extends RaceZoneSource {
  readonly renderer: SceneryZoneRenderer
  readonly work: Generator<void, boolean, void>
  ready?: boolean
}

const previews = new WeakMap<ZoneScene, ZoneBake>()

interface DesertLayout {
  readonly zones: SceneryZones
  readonly trees: Track['trees']
  readonly scenery: Track['scenery']
  readonly items: readonly ZoneItem[]
}

// Keep just the last completed, bounded placement for a rematch. The weak
// key cannot extend the geometry's lifetime. Lighting affects only the bake.
let desertLayout = new WeakMap<TrackGeometry, DesertLayout>()

function* raceLayout(track: Track, geometry: TrackGeometry, zones: SceneryZones, window?: WorldBounds) {
  const reusable = track.environmentId === 'desert' && zones.length <= LEGACY_ZONE_CELLS
  const { trees, scenery } = track
  const cached = reusable ? desertLayout.get(geometry) : undefined
  if (cached?.zones === zones && cached.trees === trees && cached.scenery === scenery) return { items: cached.items, scenes: undefined }
  const placement = prepareSceneryZones(track, geometry, zones)
  if (!placement) return
  const items = yield* placement.steps(window)
  if (reusable) desertLayout = new WeakMap([[geometry, { zones, trees, scenery, items }]])
  return { items, scenes: placement.scenes }
}

function* bakeZones(renderer: SceneryZoneRenderer, { track, geometry, night, animate }: RaceZoneSource) {
  const zones = activeSceneryZones(track)
  const coverage = zones.length > LEGACY_ZONE_CELLS ? zoneRaceCoverage(geometry.path, zones) : undefined
  const layout = yield* raceLayout(track, geometry, zones, coverage?.placementWindow)
  if (!layout || (!layout.items.length && !layout.scenes)) return false
  yield* renderer.prepare(layout.items, night, animate, coverage, layout.scenes)
  return true
}

function discardPreview(scene: ZoneScene, job: ZoneBake): void {
  if (previews.get(scene) !== job) return
  previews.delete(scene)
  job.work.return(false)
  job.renderer.destroy()
}

function* advancePreview(scene: ZoneScene, job: ZoneBake) {
  try {
    while (previews.get(scene) === job && job.ready === undefined) {
      const step = job.work.next()
      if (step.done) job.ready = step.value
      else yield
    }
  } catch (error) {
    discardPreview(scene, job)
    throw error
  }
}

function zoneBake(scene: ZoneScene, source: RaceZoneSource) {
  const old = previews.get(scene)
  if (old) discardPreview(scene, old)
  const renderer = new SceneryZoneRenderer(scene)
  const job: ZoneBake = { ...source, renderer, work: bakeZones(renderer, source) }
  previews.set(scene, job)
  return job
}

/** No sprites until the race owns the textures. Closing the scheduler on
 * Start leaves the underlying generator resumable, even partway through a sheet. */
export function raceZonePreview(scene: ZoneScene, source: RaceZoneSource) {
  let job: ZoneBake | undefined
  return {
    *prepare() {
      job = zoneBake(scene, source)
      yield* advancePreview(scene, job)
    },
    cancel() {
      if (job) discardPreview(scene, job)
    },
  }
}

function matches(job: ZoneBake, { track, geometry, night, animate }: RaceZoneSource) {
  return job.geometry === geometry && job.night === night && job.animate === animate &&
    job.track.environmentId === track.environmentId && job.track.trees === track.trees &&
    job.track.scenery === track.scenery && activeSceneryZones(job.track) === activeSceneryZones(track)
}

export function raceZones(scene: ZoneScene, track: Track, geometry: TrackGeometry, night: boolean, animate: boolean) {
  const current = previews.get(scene)
  if (!activeSceneryZones(track).length) {
    if (current) discardPreview(scene, current)
    return
  }
  const source = { track, geometry, night, animate }
  const job = current && matches(current, source) ? current : zoneBake(scene, source)
  for (const _step of advancePreview(scene, job)) { /* Finish only missing work. */ }
  previews.delete(scene)
  return job.ready ? job.renderer : undefined
}

/** Only committed editor revisions bake scenery. Strokes preview their mask separately. */
export class EditorZoneLayer {
  private rendered: SceneryZones | undefined
  private renderer: SceneryZoneRenderer | undefined
  private placement: PreparedSceneryZones | undefined

  constructor(private readonly scene: Phaser.Scene, private readonly geometry: () => TrackGeometry) {}

  invalidate(): void {
    this.rendered = undefined
  }

  render({ editor, currentTrack }: Pick<AppSnapshot, 'editor' | 'currentTrack'>, view: GroundViewport): void {
    const zones = activeSceneryZones(editor)
    if (this.rendered !== zones) {
      this.placement = zones.length ? prepareSceneryZones(editor, this.geometry()) : undefined
      this.rendered = zones
    }
    if (!this.placement) {
      this.clear()
      return
    }
    this.renderer ??= new SceneryZoneRenderer(this.scene)
    this.renderer.renderPlacement(this.placement, currentTrack?.lighting === 'night', groundViewportBounds(view))
  }

  private clear(): void {
    this.renderer?.destroy()
    this.renderer = undefined
  }

  destroy(): void {
    this.clear()
    this.placement = undefined
    this.invalidate()
  }
}
