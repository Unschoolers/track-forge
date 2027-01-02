import Phaser from 'phaser'
import type { RaceSessionPort } from '@/application/race/raceSession'
import type { Track } from '@/domain/model'
import type { DriftCourse } from '@/domain/race/driftCourse'
import { weatherDefinition, type SurfaceWeathering } from '@/domain/race/weather'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import type { RoadPath } from '@/domain/track/pathBuilder'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import { DRIFT_ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'
import { createDriftParking } from './driftGround'
import type { PlaceCone } from '@/presentation/courseCones'
import { DriftMarkings } from './driftMarkings'
import { GroundTextureRenderer, prepareRaceGround } from './environmentRenderer'
import { GroundPaintRenderer } from './groundPaintRenderer'
import { discardGroundPreview } from './paintedGroundAtlas'
import { queueRaceLoad, type RaceLoadWork } from './raceLoad'
import type { RaceSun } from './raceSun'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import { SceneryRenderer } from './sceneryRenderer'
import type { TerrainElevation } from './terrainElevation'
import { renderTrees } from './treeRenderer'
import { raceZonePreview } from './zoneSceneLayer'

type GroundRenderer = Pick<GroundTextureRenderer, 'render' | 'destroy'>

interface GroundLoadOptions {
  readonly night: boolean
  readonly lowQuality: boolean
  readonly geometry: TrackGeometryService
}

/** Drift only needs the environment ground and zones during preload. */
export function queueDriftRaceLoad(scene: Phaser.Scene, session: RaceSessionPort, track: Track, options: GroundLoadOptions): void {
  const environment = normalizeTrackEnvironmentId(track.environmentId)
  const { night, lowQuality, geometry } = options
  const surface = weatherDefinition(session.snapshot().setup?.weather).surfaceWeathering
  const prepareGround = environment !== 'cityscape' && surface !== 'snow'
  const zones = activeSceneryZones(track).length ? raceZonePreview(scene, {
    track, geometry: geometry.get(track), night,
    roadClearance: DRIFT_ZONE_ROAD_CLEARANCE,
    animate: !lowQuality && !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches,
  }) : undefined
  if (!prepareGround && !zones) return
  const textures = scene.textures
  function* prepare(): RaceLoadWork {
    if (prepareGround) {
      const paint = activeTexturePaint(track)
      for (const _step of prepareRaceGround(textures, environment, night, { lowQuality, paint, wet: surface === 'wet' })) yield 0
    }
    if (zones) for (const _step of zones.prepare()) yield 0
  }
  queueRaceLoad(scene, session, prepare(), () => {
    zones?.cancel()
    if (prepareGround) discardGroundPreview(textures)
  })
}

function createParkingGround(scene: Phaser.Scene, track: Track, wet: boolean): GroundRenderer {
  const parking = createDriftParking(scene, wet)
  const paintLayer = activeTexturePaint(track).length ? new GroundPaintRenderer(scene, wet) : undefined
  return {
    render(view, night, environment, _quality, paint) {
      parking.render(view, night)
      if (paintLayer && paint?.length) paintLayer.render(view, paint, night, environment)
    },
    destroy() {
      paintLayer?.destroy()
      parking.destroy()
    },
  }
}

export function createDriftRaceGround(scene: Phaser.Scene, track: Track, path: RoadPath, course: DriftCourse,
  { surface = 'none', placeCone }: { surface?: SurfaceWeathering; placeCone?: PlaceCone | undefined } = {}): GroundRenderer {
  const ground = normalizeTrackEnvironmentId(track.environmentId) === 'cityscape' && surface !== 'snow'
    ? createParkingGround(scene, track, surface === 'wet')
    : createRaceGround(scene, surface)
  const markings = new DriftMarkings(scene, 'drift-course')
  // Live checkpoint stripes are independently rendered by the race scene.
  markings.setCourse(path, { gates: course.gates.filter(gate => gate.kind !== 'checkpoint') }, placeCone)
  return {
    render(view, night, environment, lowQuality, paint) {
      ground.render(view, night, environment, lowQuality, paint)
      markings.render(view)
    },
    destroy() {
      markings.destroy()
      ground.destroy()
    },
  }
}

export function createRaceGround(scene: Phaser.Scene, surface: SurfaceWeathering, sun?: RaceSun): GroundRenderer {
  return new GroundTextureRenderer(scene, false, sun, surface, scene.textures)
}

export function raceSceneryRenderer(scene: Phaser.Scene, surface: SurfaceWeathering): SceneryRenderer {
  return new SceneryRenderer(
    scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.environmentScenery), undefined,
    scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery), surface,
  )
}

export function renderRaceTrees(scene: Phaser.Scene, track: Track, geometry: TrackGeometry,
  { night, surface, elevation }: { night: boolean; surface: SurfaceWeathering; elevation: TerrainElevation | undefined },
): ReturnType<typeof renderTrees> {
  return renderTrees(scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery), track.trees, night, {
    terrainSurface: geometry.path.terrainSurface,
    environment: normalizeTrackEnvironmentId(track.environmentId), elevation,
    staticGpuBatch: scene.game.renderer?.type === Phaser.WEBGL && typeof scene.add.spriteGPULayer === 'function',
    canopyGraphics: scene.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery), material: surface,
  })
}
