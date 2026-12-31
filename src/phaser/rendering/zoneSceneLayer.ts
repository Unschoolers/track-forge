import { DEFAULT_TRACK_ENVIRONMENT_ID } from '@/domain/track/trackEnvironmentId'
import { activeSceneryZones } from '@/domain/track/environmentAppearance'
import type Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import { LEGACY_ZONE_CELLS, sameZoneCell, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { Track, Tree } from '@/domain/model'
import { prepareSceneryZones, type PreparedSceneryZones } from '@/presentation/environments/zonePresentation'
import { SceneryZoneRenderer } from './sceneryZoneRenderer'
import type { ZoneScene } from './zoneRenderTypes'
import { zoneRaceCoverage } from './sceneryZoneRaceCoverage'

interface RaceZoneSource {
  readonly track: Track
  readonly geometry: TrackGeometry
  readonly night: boolean
  readonly animate: boolean
  readonly roadClearance?: number | undefined
}

interface ZoneBake extends RaceZoneSource {
  readonly renderer: SceneryZoneRenderer
  readonly work: Generator<void, boolean, void>
  ready?: boolean
}

const previews = new WeakMap<ZoneScene, ZoneBake>()

interface Obstacles {
  readonly trees: Track['trees']
  readonly scenery?: Track['scenery']
}

interface DesertLayout extends Obstacles {
  readonly zones: SceneryZones
  readonly items: readonly ZoneItem[]
  readonly roadClearance: number | undefined
}

function sameOrdered<T>(a: readonly T[] | undefined, b: readonly T[] | undefined, equal: (first: T, second: T) => boolean) {
  if (a === b) return true
  if (!a || !b || a.length !== b.length) return false
  return a.every((first, index) => {
    const second = b[index]
    return second !== undefined && equal(first, second)
  })
}

type Footprint = Pick<Tree, 'x' | 'y' | 'scale'>

function sameFootprint(a: Footprint, b: Footprint) {
  return a.x === b.x && a.y === b.y && a.scale === b.scale
}

// A saved-track read can replace all three arrays between setup and Start.
// Match the exact inputs to authoredZoneObstacles and the ordered paint cells.
function sameLayout(a: Obstacles, before: SceneryZones, track: Track, zones: SceneryZones) {
  if (before === zones && a.trees === track.trees && a.scenery === track.scenery) return true
  if (track.environmentId !== 'desert' || zones.length > LEGACY_ZONE_CELLS) return false
  return sameOrdered(a.trees, track.trees, sameFootprint) &&
    sameOrdered(a.scenery, track.scenery, (first, second) => first.kind === second.kind && sameFootprint(first, second)) &&
    sameOrdered(before, zones, sameZoneCell)
}

// Keep just the last completed, bounded placement for a rematch. The weak
// key cannot extend the geometry's lifetime. Lighting affects only the bake.
let desertLayout = new WeakMap<TrackGeometry, DesertLayout>()

function* raceLayout({ track, geometry, roadClearance }: RaceZoneSource, zones: SceneryZones, window?: WorldBounds) {
  const reusable = track.environmentId === 'desert' && zones.length <= LEGACY_ZONE_CELLS
  const { trees, scenery } = track
  const cached = reusable ? desertLayout.get(geometry) : undefined
  if (cached && cached.roadClearance === roadClearance && sameLayout(cached, cached.zones, track, zones)) return { items: cached.items, scenes: undefined }
  const placement = prepareSceneryZones(track, geometry, zones, roadClearance)
  if (!placement) return
  const items = yield* placement.steps(window)
  if (reusable) desertLayout = new WeakMap([[geometry, { zones, trees, scenery, items, roadClearance }]])
  return { items, scenes: placement.scenes }
}

function* bakeZones(renderer: SceneryZoneRenderer, source: RaceZoneSource) {
  const { track, geometry, night, animate } = source
  const zones = activeSceneryZones(track)
  const coverage = zones.length > LEGACY_ZONE_CELLS ? zoneRaceCoverage(geometry.path, zones) : undefined
  const layout = yield* raceLayout(source, zones, coverage?.placementWindow)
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
  if (old && matches(old, source)) return old
  if (old) discardPreview(scene, old)
  const renderer = new SceneryZoneRenderer(scene, source.track.environmentId ?? DEFAULT_TRACK_ENVIRONMENT_ID)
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

function matches(job: ZoneBake, { track, geometry, night, animate, roadClearance }: RaceZoneSource) {
  return job.geometry === geometry && job.night === night && job.animate === animate &&
    job.roadClearance === roadClearance && job.track.environmentId === track.environmentId &&
    sameLayout(job.track, activeSceneryZones(job.track), track, activeSceneryZones(track))
}

export function raceZones(scene: ZoneScene, track: Track, geometry: TrackGeometry, night: boolean,
  presentation: boolean | Pick<RaceZoneSource, 'animate' | 'roadClearance'>,
) {
  const current = previews.get(scene)
  if (!activeSceneryZones(track).length) {
    if (current) discardPreview(scene, current)
    return
  }
  const source = { track, geometry, night, ...(typeof presentation === 'boolean' ? { animate: presentation } : presentation) }
  const job = zoneBake(scene, source)
  for (const _step of advancePreview(scene, job)) { /* Finish only missing work. */ }
  previews.delete(scene)
  return job.ready ? job.renderer : undefined
}

/** Only committed editor revisions bake scenery. Strokes preview their mask separately. */
export class EditorZoneLayer {
  private rendered: SceneryZones | undefined
  private renderedRoadClearance: number | undefined
  private renderer: SceneryZoneRenderer | undefined
  private placement: PreparedSceneryZones | undefined

  constructor(private readonly scene: Phaser.Scene, private readonly geometry: () => TrackGeometry,
    private readonly roadClearance?: () => number | undefined,
  ) {}

  invalidate(): void {
    this.rendered = undefined
  }

  render({ editor, currentTrack }: Pick<AppSnapshot, 'editor' | 'currentTrack'>, view: GroundViewport): void {
    const zones = activeSceneryZones(editor)
    const roadClearance = this.roadClearance?.()
    if (this.rendered !== zones || this.renderedRoadClearance !== roadClearance) {
      this.placement = zones.length ? prepareSceneryZones(editor, this.geometry(), zones, roadClearance) : undefined
      this.rendered = zones
      this.renderedRoadClearance = roadClearance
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
