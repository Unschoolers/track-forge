import { discardGroundPreview } from './paintedGroundAtlas'
import type Phaser from 'phaser'
import type { Track } from '@/domain/model'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { prepareRoadContacts } from '@/domain/race/trackContext'
import { prepareAllTerraceArt, prepareTerrainTerraceArt } from '@/presentation/environments/terraceAtlas'
import { prepareEnvironmentBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import type { RaceLoadWork } from './raceLoad'
import { schedulePreviewSlice } from './racePreparationTasks'
import { raceZonePreview } from './zoneSceneLayer'
import type { TexturePaint } from '@/domain/track/texturePaint'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type { SceneryZones } from '@/domain/track/sceneryZones'
import { groundFrame } from '@/presentation/environments/daylightArt'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { prepareRaceAtlas } from '@/phaser/rendering/raceBitmapAtlas'
import { RACE_CAMERA_TUNING } from '@/phaser/camera/raceCamera'
import { prepareBridgePresentation } from '@/phaser/rendering/bridgeRenderer'
import { ensureGroundTexture, prepareRaceGround, type GroundAtlasTextures, type GroundTextureManager } from '@/phaser/rendering/environmentRenderer'
import { buildLampLights, prepareLampPosts } from '@/phaser/rendering/lampPostRenderer'
import { visibleGroundTilesForViewport } from '@/presentation/environments/groundTexture'
import { prepareNightBeamTexture, prepareNightLampTextures } from './nightRenderer'
import { prepareVehicleLightTextures } from './vehicleLightRenderer'
import { prepareVehicleShadowTextures } from './vehicleShadowRenderer'

const SLICE_BUDGET_MS = 3

interface GroundPreparation {
  readonly textures: GroundTextureManager
  readonly width: number
  readonly height: number
  readonly lowQuality?: boolean
  readonly animatedTerrain?: boolean
  readonly paint?: TexturePaint | undefined
  readonly zonePreview?: { prepare(): Generator<void>; cancel(): void } | undefined
  readonly roadZones?: SceneryZones | undefined
  readonly atlasTextures?: GroundAtlasTextures
}

export function usesAnimatedTerrain(game: Phaser.Game, lowQuality: boolean): boolean {
  return !lowQuality && !!game.renderer && 'gl' in game.renderer &&
    !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
}

export function raceGroundPreparation(game: Phaser.Game, track: Track, geometry: TrackGeometry, night: boolean, lowQuality: boolean): GroundPreparation {
  const zones = activeSceneryZones(track)
  const animate = !lowQuality && !globalThis.matchMedia?.('(prefers-reduced-motion: reduce)').matches
  return {
    textures: game.textures, width: game.scale.width, height: game.scale.height, paint: activeTexturePaint(track),
    roadZones: roadsideZones(normalizeTrackEnvironmentId(track.environmentId), zones), lowQuality, atlasTextures: game.textures,
    animatedTerrain: usesAnimatedTerrain(game, lowQuality),
    zonePreview: zones.length ? raceZonePreview(game.scene.getScene('RaceScene'), {
      track, geometry, night, animate,
    }) : undefined,
  }
}

export function releaseGroundPreparation(ground?: GroundPreparation): void {
  ground?.zonePreview?.cancel()
  if (ground?.atlasTextures) discardGroundPreview(ground.atlasTextures)
}

/** Shared, track-independent materials should not cost a race launch or frame. */
export function* prependStartupRaceEffects(textures: Phaser.Textures.TextureManager, webgl: boolean, work: RaceLoadWork): RaceLoadWork {
  for (const _step of prepareVehicleShadowTextures(textures)) yield 0
  prepareVehicleLightTextures(textures)
  yield 0
  prepareNightBeamTexture(textures)
  yield 0
  for (const _step of prepareNightLampTextures(textures, webgl)) yield 0
  yield* work
}

export function* prepareStartupAtlas(textures: GroundAtlasTextures, track: Track, geometry: TrackGeometry,
  night: boolean, { surface, animatedTerrain }: { surface: SurfaceWeathering; animatedTerrain: boolean }): RaceLoadWork {
  if (animatedTerrain) for (const _step of prepareAllTerraceArt()) yield 0
  for (const _step of prepareRoadContacts(geometry.path)) yield 0
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  for (const _step of prepareEnvironmentBitmapArt(environment, night, surface)) yield 0
  yield* prepareRaceAtlas(textures, geometry, night, environment, {
    surface, roadZones: roadsideZones(environment, activeSceneryZones(track)),
  })
}

function* prepareGroundPresentation(
  environmentId: TrackEnvironmentId,
  night: boolean,
  ground: GroundPreparation | undefined,
  surface: SurfaceWeathering,
): Generator<void, void, void> {
  const snow = surface === 'snow'
  if (ground?.atlasTextures && !snow) {
    yield* prepareRaceGround(ground.atlasTextures, environmentId, night, { lowQuality: ground.lowQuality ?? false, wet: surface === 'wet', paint: ground.paint })
  } else if (ground && !snow) {
    const { textures, width, height } = ground
    // RaceScene starts with the camera at its default scroll and zoom.
    const tiles = visibleGroundTilesForViewport({
      centerX: width / 2,
      centerY: height / 2,
      width,
      height,
      zoom: 1,
      rotation: 0,
      minimumZoom: RACE_CAMERA_TUNING.minimumZoom,
    })
    const variants = new Set(tiles.map(tile => groundFrame(tile, night)))
    for (const variant of variants) {
      ensureGroundTexture(textures, environmentId, variant, night, ground.lowQuality)
      yield
    }
  }
}

function* prepareSceneMaterials(
  geometry: TrackGeometry,
  environmentId: TrackEnvironmentId,
  night: boolean,
  ground: GroundPreparation | undefined,
  surface: SurfaceWeathering,
): Generator<void, void, void> {
  yield* prepareGroundPresentation(environmentId, night, ground, surface)
  if (ground?.zonePreview) yield* ground.zonePreview.prepare()
  yield* prepareBridgePresentation(geometry)
  const lamps = yield* prepareLampPosts(geometry)
  if (night) buildLampLights(lamps)
  // Keep the first preview slices available for visible ground and scenery.
  yield* prepareRoadContacts(geometry.path)
}

export function* prepareRacePresentation(
  geometry: TrackGeometry,
  ground: GroundPreparation | undefined,
  { environmentId, night, surface, stage }: {
    environmentId: TrackEnvironmentId
    night: boolean
    surface: SurfaceWeathering
    stage: 'preview' | 'launch'
  },
): RaceLoadWork {
  for (const _step of prepareEnvironmentBitmapArt(environmentId, night, surface)) yield 0
  // Give the flyover's spare time to resumable pages first. On Start
  // finish the other layers before reporting the exact atlas percentage.
  const materials = prepareSceneMaterials(geometry, environmentId, night, ground, surface)
  if (stage === 'launch') {
    for (const _step of materials) yield 0
    // Slice the hill artwork during local preload. Nearby and editor races
    // can still obtain the identical sheet synchronously at scene creation.
    if (ground?.animatedTerrain && surface !== 'snow' && geometry.path.terrainSurface.contours.some(c => c.kind === 'hill')) {
      for (const _step of prepareTerrainTerraceArt(environmentId, night)) yield 0
    }
  }
  if (ground?.atlasTextures) {
    yield* prepareRaceAtlas(ground.atlasTextures, geometry, night, environmentId, { surface, roadZones: ground.roadZones })
  }
  if (stage === 'preview') for (const _step of materials) yield 1
}

export class RacePresentationPreparation {
  private work: RaceLoadWork | undefined
  private cancelSlice: (() => void) | undefined
  private foreground = true
  private releasePreview: (() => void) | undefined

  constructor(
    private readonly schedule = schedulePreviewSlice,
    private readonly now = () => performance.now(),
    private readonly reportFailure: (error: unknown) => void =
      error => console.error('Race presentation prewarm failed; normal rendering will continue.', error),
  ) {}

  prepare(
    geometry: TrackGeometry,
    environmentId: TrackEnvironmentId,
    night: boolean,
    ground?: GroundPreparation,
    surface: SurfaceWeathering = 'none',
  ): () => void {
    this.cancel()
    const work = prepareRacePresentation(geometry, ground, { environmentId, night, surface, stage: 'preview' })
    const release = () => releaseGroundPreparation(ground)
    this.releasePreview = release
    this.work = work
    this.scheduleSlice()
    return () => {
      if (this.releasePreview === release) this.cancel()
    }
  }

  setForeground(foreground: boolean): void {
    this.foreground = foreground
    if (foreground) this.scheduleSlice()
    else this.unscheduleSlice()
  }

  cancel(): void {
    this.releasePreview?.()
    this.handoff()
  }

  /** On launch the scene takes the prepared pages, including partial work. */
  handoff(): void {
    this.unscheduleSlice()
    this.work?.return()
    this.work = undefined
    this.releasePreview = undefined
  }

  private unscheduleSlice(): void {
    const cancel = this.cancelSlice
    this.cancelSlice = undefined
    cancel?.()
  }

  private scheduleSlice(): void {
    const work = this.work
    if (!this.foreground || !work || this.cancelSlice) return
    const cancel: () => void = this.schedule(() => {
      if (this.cancelSlice !== cancel) return
      this.cancelSlice = undefined
      const deadline = this.now() + SLICE_BUDGET_MS
      try {
        do {
          if (work.next().done) {
            this.work = undefined
            return
          }
        } while (this.now() < deadline)
      } catch (error) {
        // A race can still use regular synchronous rendering, but prewarm
        // failures must remain visible rather than disappearing silently.
        this.cancel()
        this.reportFailure(error)
        return
      }
      this.scheduleSlice()
    })
    this.cancelSlice = cancel
  }
}
