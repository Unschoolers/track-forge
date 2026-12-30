import { showPlaygroundObjectives } from '@/phaser/rendering/playgroundLoader'
import { activeTexturePaint } from '@/domain/track/environmentAppearance'
import { manualSceneryCover } from '@/phaser/rendering/sceneryCover'
import { raceZones } from '@/phaser/rendering/zoneSceneLayer'
import { queueRaceLoad } from '@/phaser/rendering/raceLoad'
import { prepareRacePresentation, raceGroundPreparation, releaseGroundPreparation } from '@/phaser/rendering/racePresentationPreparation'
import { hideCoveredRacePresentation } from '@/phaser/rendering/raceResultsPresentation'
import { VehicleShadowRenderer } from '@/phaser/rendering/vehicleShadowRenderer'
import { VehicleLightRenderer } from '@/phaser/rendering/vehicleLightRenderer'
import { localLineupAppearance } from '@/application/multiplayer/nearbyRaceLineup'
import { shopAppearanceWithTrial, type ShopAppearance } from '@/domain/progression/shopAppearance'
import type { GraphicsQuality } from '@/application/ports/storage'
import { equippedShopAppearance } from '@/domain/progression/shopEquipmentAppearance'
import { raceShopAppearance } from '@/application/race/raceShopAppearance'
import { loadStudioSkin } from '@/presentation/loadStudioSkin'
import { seasonalVehicleBitmap, vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { inputForPedals } from '@/phaser/input/raceInput'
import type { Vector2 } from '@/domain/model'
import type { RaceState, RaceVehicle } from '@/domain/race/raceState'
import { canRequestManualRecovery } from '@/application/race/manualRecoveryAvailability'
import { manualRecoverySignal } from '@/application/race/racePresentation'
import Phaser from 'phaser'
import type { AppSnapshot } from '@/application/appState'
import { allowDriveApproach, driveApproach } from '@/phaser/camera/editorDriveCamera'
import type { EditorCamera } from '@/phaser/camera/editorCamera'
import { NightBeamRenderer, createLampLayers } from '@/phaser/rendering/nightRenderer'
import { renderRaceTrackGeometryBase, type RaceTrackVisibility } from '@/phaser/rendering/trackRenderer'
import {
  renderVehicleShadows, renderVehicles, renderGhostVehicle, renderNearbyVehicle,
  renderBoostFlames, renderCoveredPlayerOutline, transformVehicleLights,
  type VehicleLightTransform, vehicleScaleOnPath, elevationVisualScale,
} from '@/phaser/rendering/vehicleRenderer'
import type { SceneControllerPort } from '@/phaser/scenes/EditorScene'
import type { RaceFrameDiagnostics } from '@/infrastructure/qa/raceFrameDiagnostics'
import type { RacePerformance } from '@/infrastructure/qa/racePerformance'
import type { RaceSessionPort, RaceSetup } from '@/application/race/raceSession'
import type { RaceControlsPort } from '@/application/ports/input'
import { advanceRaceCamera, createRaceCamera, raceCameraView, raceCameraRotation,
  RACE_CAMERA_TUNING, type RaceCameraState } from '@/phaser/camera/raceCamera'
import { createRaceCheckpointBatches, type RaceCheckpointBatch } from '@/phaser/rendering/trackCues'
import { NearbyTireEffects, type NearbyEffectPose } from '@/phaser/rendering/nearbyTireEffects'
import { renderRaceEffects, type RaceEffectLayer } from '@/phaser/rendering/raceEffectsRenderer'
import { playerTireColors, type PlayerTireColors } from '@/phaser/rendering/playerTireColors'
import { RaceVehicleLayers } from '@/phaser/rendering/raceVehicleLayers'
import { RaceLightTrails } from '@/phaser/rendering/raceLightTrails'
import { NativeRaceParticles } from '@/phaser/rendering/nativeRaceParticles'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { renderTrees } from '@/phaser/rendering/treeRenderer'
import { buildTerrainPresentation, renderTerrainPrimitives } from '@/phaser/rendering/terrainRenderer'
import { type StaticWorldBatch, chunkRaceTerrain, collectNearbyBatches, terrainChunkVisible, terrainVisibilityWindow, updateVisibleGraphics } from '@/phaser/rendering/raceTerrainChunks'
import { groundViewportBounds, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import { terrainDetailForView } from '@/phaser/rendering/terrainDetail'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { racePlayerSkin, VehicleSpriteRenderer } from '@/phaser/rendering/vehicleSpriteRenderer'
import { preloadTopperAtlas, TopperSpriteRenderer } from '@/phaser/rendering/topperSpriteRenderer'
import { PaintRarityEffects } from '@/phaser/rendering/paintRarityEffects'
import { DEFAULT_PLAYER_IDENTITY, TOPPER_COLORS } from '@/application/multiplayer/playerIdentity'
import { buildBridgePresentation, bridgeRenderPasses, chunkBridgePrimitives, getBridgeDeckOcclusion,
  renderBridgeDeck, renderBridgeSideWalls, renderBridgeUnderlay, type BridgeDeckOcclusion,
} from '@/phaser/rendering/bridgeRenderer'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import { preloadWetRoadNormal } from '@/phaser/rendering/wetRoadMaterial'
import { createRaceWeather, type RaceWeatherRenderer } from '@/phaser/rendering/raceWeather'
import { weatherDefinition } from '@/domain/race/weather'
import { WORLD_LIGHTING } from '@/phaser/rendering/lighting'
import { raceTerrainEffects, type RaceTerrainEffects } from '@/phaser/rendering/raceTerrainEffects'
import { RaceSun, raceSunConfig } from '@/phaser/rendering/raceSun'
import { getTrackEnvironment } from '@/presentation/environments'
import { normalizeTrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'
import { raceBoundsVisibility } from '@/phaser/rendering/raceTileVisibility'
import { createRoadsideTurnSignBatches } from '@/phaser/rendering/roadsideTurnSignRenderer'
import { bindRacePointer, type RacePointerBinding } from '@/phaser/input/racePointer'

const MAX_RENDERED_SKIDS = 240
const MAX_RENDERED_PARTICLES = 180
const LOW_RENDERED_PARTICLES = 90
const BOOST_FLAME_PULSE_RADIANS_PER_SECOND = 102
const MILLISECONDS_PER_SECOND = 1000
const EMPTY_SCENERY = [] as const
const DEFAULT_EFFECT_LAYERS: readonly [RaceEffectLayer, RaceEffectLayer] = [{}, { raised: true }]
const EMPTY_BITMAP_COVERAGE = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] as const

export class RaceScene extends Phaser.Scene {
  private groundRenderer: GroundTextureRenderer | undefined
  private raceSun: RaceSun | undefined
  private terrainEffects: RaceTerrainEffects | undefined
  private raceWeather: RaceWeatherRenderer | undefined
  private projectTrees: ReturnType<typeof renderTrees>
  private propCover: ReturnType<typeof manualSceneryCover>
  private zoneRenderer: ReturnType<typeof raceZones>
  private environmentSceneryRenderer: SceneryRenderer | undefined
  private terrainChunks: { graphics: Phaser.GameObjects.Graphics; bounds: WorldBounds; hill: boolean; primitives: number }[] = []
  // Updated only when the culling window changes, not for every display frame.
  private hillBatches = 0
  private hillPrimitives = 0
  private waterBatches = 0
  private waterPrimitives = 0
  private bridgeBatches = 0
  private bridgePrimitives = 0
  private lampBatches = 0
  private terrainVisibilityBounds: WorldBounds | undefined
  private effectViewport: WorldBounds | undefined
  private vehicleLayers: RaceVehicleLayers | undefined
  private roadVisibilityBounds: WorldBounds | undefined
  private updateRoadRibbonVisibility: RaceTrackVisibility | undefined
  private vehicleShadows: VehicleShadowRenderer | undefined
  private vehicleGraphics?: Phaser.GameObjects.Graphics
  private upperVehicleGraphics?: Phaser.GameObjects.Graphics
  private vehicleSprites: VehicleSpriteRenderer | undefined
  private topperSprites: TopperSpriteRenderer | undefined
  private isCoveredByBridgeDeck: BridgeDeckOcclusion | undefined
  private effectGraphics?: Phaser.GameObjects.Graphics
  private lowerRaceEffects?: Phaser.GameObjects.Graphics
  private upperRaceEffects?: Phaser.GameObjects.Graphics
  private nativeParticles: NativeRaceParticles | undefined
  private nearbyTires: NearbyTireEffects | undefined
  private lightTrails: RaceLightTrails | undefined
  private nearbyFrames: readonly NearbyEffectPose[] = []
  private raceEffectLayers = DEFAULT_EFFECT_LAYERS
  private desertParticles = false
  private lampGraphics: StaticWorldBatch[] = []
  private readonly nearbyLamps: StaticWorldBatch[] = []
  private turnSignGraphics: StaticWorldBatch[] = []
  private bridgeGraphics: { graphics: Phaser.GameObjects.Graphics; bounds: WorldBounds; primitives: number }[] = []
  private staticGraphicsVisibilityBounds: WorldBounds | undefined
  private nightBeamRenderer: NightBeamRenderer | undefined
  private vehicleLights: VehicleLightRenderer | undefined
  private checkpointGraphics: RaceCheckpointBatch[] = []
  private renderedNextCheckpoint: number | undefined
  private snapshot: AppSnapshot | undefined
  private raceCamera: RaceCameraState | undefined
  private pointerBinding: RacePointerBinding | undefined
  private boostRequestPending = false
  private reducedMotion = false
  private localCountdownFrame: 'waiting' | 'submitted' | 'presented' = 'waiting'
  private readonly onLocalCountdownRender = (): void => {
    this.localCountdownFrame = 'presented'
  }

  private readonly geometry: TrackGeometryService
  private readonly racePerformance: RacePerformance | undefined
  private readonly frameDiagnostics: RaceFrameDiagnostics | undefined
  private readonly renderFrameSeconds: (() => number | undefined) | undefined
  private readonly renderPixelRatio: () => number
  private readonly editorCamera: (() => EditorCamera) | undefined

  constructor(
    private readonly controller: SceneControllerPort,
    private readonly raceSession: RaceSessionPort,
    private readonly controls: RaceControlsPort,
    { geometry, racePerformance, frameDiagnostics, editorCamera, renderPixelRatio = () => 1, renderFrameSeconds }: {
      editorCamera?: () => EditorCamera
      geometry: TrackGeometryService
      racePerformance?: RacePerformance | undefined
      frameDiagnostics?: RaceFrameDiagnostics | undefined
      renderFrameSeconds?: () => number | undefined
      renderPixelRatio?: (() => number) | undefined
    },
  ) {
    super({ key: 'RaceScene' })
    this.geometry = geometry
    this.racePerformance = racePerformance
    this.frameDiagnostics = frameDiagnostics
    this.renderFrameSeconds = renderFrameSeconds
    this.renderPixelRatio = renderPixelRatio
    this.editorCamera = editorCamera
  }

  preload(): void {
    preloadTopperAtlas(this)
    const snapshot = this.controller.snapshot()
    const track = snapshot.currentTrack
    if (!track) return
    const { setup } = this.raceSession.snapshot()
    const night = setup?.lighting === 'night'
    const lowQuality = snapshot.preferences.graphicsQuality === 'low'
    const environment = normalizeTrackEnvironmentId(track.environmentId)
    preloadWetRoadNormal(this, environment, setup?.weather, snapshot.preferences.graphicsQuality ?? 'medium')
    // Nearby arms a shared clock. Only a local launch can wait for more slices.
    if (setup && setup.mode !== 'nearby' && !setup.editorTestDrive) {
      const geometry = this.geometry.get(track)
      const ground = raceGroundPreparation(this.game, track, geometry, night, lowQuality)
      const surface = weatherDefinition(setup.weather).surfaceWeathering
      const work = prepareRacePresentation(geometry, ground, { environmentId: environment, night, surface, stage: 'launch' })
      queueRaceLoad(this, this.raceSession, work, () => releaseGroundPreparation(ground))
    }
    const config = raceSunConfig(window.location.search, night, lowQuality)
    if (!config || this.game.renderer.type !== Phaser.WEBGL) return
    const sun = new RaceSun(this, environment, config)
    this.raceSun = sun
    // Shutdown can interrupt preload before create binds the race inputs.
    this.events.once('shutdown', () => {
      sun.destroy()
      this.raceSun = undefined
    })
    sun.preload()
  }

  create(): void {
    this.localCountdownFrame = 'waiting'
    this.snapshot = this.controller.snapshot()
    this.reducedMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches === true
    const track = this.snapshot.currentTrack
    const initialRace = this.raceSession.snapshot().state
    if (!track || !initialRace) {
      this.controller.dispatch({ type: 'go-home' })
      return
    }
    const initialPlayer = initialRace.vehicles.find(vehicle => vehicle.player)
    if (initialPlayer) this.raceCamera = createRaceCamera(initialPlayer, {
      comfortMode: this.snapshot.preferences.comfortCameraEnabled === true,
      viewport: this.logicalCameraViewport(),
    })
    this.recordRendererDimensions()
    const night = this.raceSession.snapshot().setup?.lighting === 'night'
    this.desertParticles = normalizeTrackEnvironmentId(track.environmentId) === 'desert'
    const environment = getTrackEnvironment(track.environmentId)
    const palette = night ? environment.night : environment.day
    const geometry = this.geometry.get(track)
    this.createGroundLayers(geometry, night, palette)
    const tireColors = this.createVehicleLayers(this.snapshot, night, initialPlayer?.id)
    this.createEffectLayers(night, this.snapshot, tireColors)
    this.isCoveredByBridgeDeck = getBridgeDeckOcclusion(geometry)
    if (this.snapshot.editorTestDrive && this.game.scene.isActive('EditorScene')) this.game.scene.sleep('EditorScene')
    const hasRaceBitmap = this.createTerrainAndScenery(track, geometry, night, palette)
    if (!hasRaceBitmap) this.createBridgeLayers(geometry, night, track.environmentId)
    this.turnSignGraphics = createRoadsideTurnSignBatches(this, track, geometry, initialRace.reversed, night)
    this.createWeather(geometry, night, track)
    this.createCheckpointLayers(geometry, initialRace, initialPlayer)
    this.staticGraphicsVisibilityBounds = undefined
    this.bindRaceSceneLifecycle()
  }

  private createCheckpointLayers(geometry: TrackGeometry, race: RaceState, player: RaceVehicle | undefined): void {
    if ((this.snapshot?.editorTestDrive || this.snapshot?.arcade) && showPlaygroundObjectives(this, this.raceSession, this.controller, {
      removeVehicle: () => {
        this.disposeVehicles()
        this.vehicleGraphics?.clear()
        this.upperVehicleGraphics?.clear()
        this.effectGraphics?.clear()
      },
      refreshGround: rotation => this.renderGroundPresentation(this.raceSession.snapshot().setup?.lighting === 'night', rotation),
    })) return
    this.renderedNextCheckpoint = player ? race.timingGates?.[player.nextSector - 1] : undefined
    this.checkpointGraphics = createRaceCheckpointBatches(this, geometry.path, race.recoveryCheckpoints ?? [], this.renderedNextCheckpoint)
  }

  private createGroundLayers(geometry: TrackGeometry, night: boolean, palette: ReturnType<typeof getTrackEnvironment>['day']): void {
    this.cameras.main.setBackgroundColor(palette.raceGround)
    this.cameras.main.setZoom(this.renderPixelRatio())
    this.raceSun = this.raceSun?.startIfReady(geometry.path.points)
    const surface = weatherDefinition(this.raceSession.snapshot().setup?.weather).surfaceWeathering
    this.groundRenderer = new GroundTextureRenderer(this, false, this.raceSun, surface, this.textures)
    this.renderGroundPresentation(night)
    this.environmentSceneryRenderer = new SceneryRenderer(
      this.add.graphics().setDepth(WORLD_RENDER_DEPTH.environmentScenery), undefined,
      this.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery), surface,
    )
  }

  private createEffectLayers(night: boolean, snapshot: AppSnapshot, tireColors: PlayerTireColors | undefined): void {
    this.effectGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.effect)
    this.lowerRaceEffects = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.lowerRaceEffect)
    this.upperRaceEffects = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.upperRaceEffect)
    if (this.raceSession.snapshot().setup?.mode === 'nearby')
      this.nearbyTires = new NearbyTireEffects(snapshot.preferences.graphicsQuality ?? 'medium', this.reducedMotion)
    if (this.game.renderer && this.game.renderer.type === Phaser.WEBGL && typeof this.add.particles === 'function') {
      this.nativeParticles = new NativeRaceParticles(this, WORLD_RENDER_DEPTH.lowerRaceEffect + 0.01, this.desertParticles, snapshot.preferences.graphicsQuality === 'low', WORLD_RENDER_DEPTH.upperRaceEffect + 0.01)
    }
    const ground = { nativeParticles: this.nativeParticles !== undefined, desert: this.desertParticles, tireColors }
    this.raceEffectLayers = [ground, { ...ground, raised: true }]
    if (night) {
      const surface = weatherDefinition(this.raceSession.snapshot().setup?.weather).surfaceWeathering
      this.nightBeamRenderer = new NightBeamRenderer(this, surface === 'wet' ? Phaser.BlendModes.SCREEN : Phaser.BlendModes.ADD, surface === 'none' ? undefined : surface)
      this.vehicleLights = new VehicleLightRenderer(this, Phaser.BlendModes.ADD)
    }
  }

  private recordRendererDimensions(): void {
    if (this.frameDiagnostics) {
      const canvas = this.game.canvas
      const display = canvas.getBoundingClientRect()
      this.frameDiagnostics.setRenderer(this.game.renderer.type === Phaser.WEBGL ? 'webgl' : 'canvas',
        canvas.width, canvas.height, {
          cssWidth: display.width, cssHeight: display.height, devicePixelRatio: window.devicePixelRatio,
        })
    }
  }

  private createVehicleLayers(snapshot: AppSnapshot, night: boolean, playerId: string | undefined): PlayerTireColors | undefined {
    this.vehicleShadows = new VehicleShadowRenderer(this)
    this.vehicleGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.lowerVehicle)
    this.upperVehicleGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.upperVehicle)
    const quality = snapshot.preferences.graphicsQuality ?? 'medium'
    const { rarityEffects, reflectionLight } = this.vehicleLighting(quality, night)
    const race = this.raceSession.snapshot()
    const setup = race.setup
    const garage = snapshot.quests?.ledger.paintGarage
    const nearbyPaints = this.raceSession.nearbyPaints?.()
    const lineup = setup?.mode === 'nearby' ? localLineupAppearance(nearbyPaints, setup.car) : undefined
    const playerAppearance = lineup ?? this.racePlayerAppearance(snapshot, setup)
    const skin = seasonalVehicleBitmap(playerAppearance.skin)
    this.topperSprites = new TopperSpriteRenderer(this, this.reducedMotion)
    this.vehicleSprites = new VehicleSpriteRenderer(this, undefined, garage,
      { ghost: race.ghost ?? undefined, nearbyPaints, loadNearbySkin: loadStudioSkin, skin,
        renderPixelRatio: this.renderPixelRatio(), sun: this.raceSun, rarityEffects, reflectionLight, playerAppearance, shopTrial: setup?.shopTrial })
    this.createLightTrails(quality, playerAppearance, setup)
    return playerTireColors(playerId, playerAppearance, setup?.shopTrial)
  }

  private vehicleLighting(quality: GraphicsQuality, night: boolean) {
    const reducedMotion = this.reducedMotion
    const webgl = this.game.renderer?.type === Phaser.WEBGL
    const rarityEffects = new PaintRarityEffects(this, quality, night, reducedMotion, webgl && typeof this.add.particles === 'function')
    const reflectionLight = this.raceSun?.reflectionLight ?? {
      angle: night ? -.65 : Math.atan2(-WORLD_LIGHTING.sunShadowDirection.y, -WORLD_LIGHTING.sunShadowDirection.x),
      strength: night ? .66 : .56,
    }
    const dynamic = webgl && quality !== 'low' && !reducedMotion
    return { rarityEffects, reflectionLight: { ...reflectionLight, night, dynamic } }
  }

  private createLightTrails(quality: GraphicsQuality, appearance: ShopAppearance, setup: RaceSetup | null): void {
    const color = shopAppearanceWithTrial(appearance, setup?.shopTrial)?.lightTrails
    if (!this.reducedMotion && (color || setup?.mode === 'nearby')) this.lightTrails = new RaceLightTrails(this, quality, color)
  }

  private racePlayerAppearance(snapshot: AppSnapshot, setup: RaceSetup | null) {
    const car = setup?.car ?? snapshot.preferences.car
    const skinTrial = setup?.skinTrial
    if (!skinTrial) return raceShopAppearance(snapshot, car)
    return equippedShopAppearance({ car, garage: snapshot.quests?.ledger.paintGarage,
      skin: racePlayerSkin(car, snapshot.quests, skinTrial), wallet: undefined })
  }

  private createWeather(geometry: TrackGeometry, night: boolean, track: NonNullable<AppSnapshot['currentTrack']>): void {
    const weather = this.raceSession.snapshot().setup?.weather
    const surface = weatherDefinition(weather).surfaceWeathering
    const environment = normalizeTrackEnvironmentId(track.environmentId)
    const quality = this.snapshot?.preferences.graphicsQuality ?? 'medium'
    const webgl = this.game.renderer?.type === Phaser.WEBGL
    this.lampGraphics = createLampLayers(this, geometry, environment, {
      night, stormDay: !night && surface !== 'none',
      stormNight: surface === 'none' ? undefined : surface,
      blend: Phaser.BlendModes.ADD, webgl,
    })
    if (!this.reducedMotion && surface !== 'snow') {
      this.terrainEffects = raceTerrainEffects(this, geometry, {
        surface, night, sun: !!this.raceSun, environment,
        animate: quality !== 'low' && webgl, elevation: this.updateRoadRibbonVisibility?.bitmap?.elevation,
      })
    }
    this.raceWeather = createRaceWeather(this, weather, geometry, {
      night, quality,
      environment, reducedMotion: this.reducedMotion, track,
    })
  }

  private bindRaceSceneLifecycle(): void {
    window.addEventListener('keydown', this.onKeyDown)
    window.addEventListener('keyup', this.onKeyUp)
    this.pointerBinding = bindRacePointer(
      this.game.canvas, 'steering', this.controls, { onChange: undefined,
      getSensitivity: () => this.controller.snapshot().preferences.steeringSensitivity,
      canStart: () => (this.controller.snapshot().preferences.steeringLayout ?? 'drag') === 'drag' },
    )
    window.addEventListener('blur', this.onBlur)
    document.addEventListener('visibilitychange', this.onVisibility)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.dispose, this)
    if (this.raceSession.snapshot().setup?.mode === 'nearby') {
      this.controller.dispatch({ type: 'nearby-scene-ready' })
    }
  }

  private terrainMotion(): boolean {
    return !this.reducedMotion && this.snapshot?.preferences.graphicsQuality !== 'low' && this.game.renderer?.type === Phaser.WEBGL
  }

  private createTerrainAndScenery(
    track: NonNullable<AppSnapshot['currentTrack']>,
    geometry: TrackGeometry,
    night: boolean,
    palette: ReturnType<typeof getTrackEnvironment>['day'],
  ): boolean {
    this.updateRoadRibbonVisibility = renderRaceTrackGeometryBase(
      this, geometry, night, normalizeTrackEnvironmentId(track.environmentId),
      { surface: weatherDefinition(this.raceSession.snapshot().setup?.weather).surfaceWeathering, track,
        motion: this.terrainMotion() },
    )
    const bitmap = this.updateRoadRibbonVisibility?.bitmap
    this.createTerrainChunks(geometry.path.terrainSurface, bitmap !== undefined, night, palette)
    this.zoneRenderer = raceZones(this, track, geometry, night, !this.reducedMotion && this.snapshot?.preferences.graphicsQuality !== 'low')
    if (this.environmentSceneryRenderer) this.environmentSceneryRenderer.elevation = bitmap?.elevation
    this.propCover = manualSceneryCover(track, bitmap?.elevation)
    this.renderTrackTrees(track, geometry, night)
    if (bitmap && this.raceCamera) this.renderRaceBitmap(bitmap)
    return bitmap !== undefined
  }

  private createTerrainChunks(
    terrain: TrackGeometry['path']['terrainSurface'],
    hasBitmap: boolean,
    night: boolean,
    palette: ReturnType<typeof getTrackEnvironment>['day'],
  ): void {
    // The complete atlas already includes terrain and projected hill shadows.
    const primitives = hasBitmap ? [] : buildTerrainPresentation(terrain, terrainDetailForView(terrain.authoredCellCount, 1))
    this.terrainChunks = chunkRaceTerrain(primitives).map(({ primitive, bounds }) => {
      const graphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.terrain)
      renderTerrainPrimitives(graphics, [primitive], night, palette)
      const hill = primitive.kind === 'hill-shadow' || primitive.kind === 'hill-slope' || primitive.kind === 'hill-plateau'
      const count = primitive.kind === 'shoreline'
        ? primitive.rings.reduce((total, ring) => total + ring.length, 0)
        : primitive.kind === 'water' ? primitive.triangles.length + primitive.texture.length
        : primitive.kind === 'hill-slope' ? primitive.facets.length : primitive.triangles.length
      return { graphics, bounds, hill, primitives: count }
    })
  }

  private renderTrackTrees(track: NonNullable<AppSnapshot['currentTrack']>, geometry: TrackGeometry, night: boolean): void {
    const sceneryGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery)
    const treeCanopies = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.tallScenery)
    this.projectTrees = renderTrees(
      sceneryGraphics, track.trees, night, { terrainSurface: geometry.path.terrainSurface,
      environment: normalizeTrackEnvironmentId(track.environmentId), elevation: this.updateRoadRibbonVisibility?.bitmap?.elevation,
      staticGpuBatch: this.game.renderer !== undefined && this.game.renderer.type === Phaser.WEBGL && typeof this.add.spriteGPULayer === 'function',
      canopyGraphics: treeCanopies,
      material: weatherDefinition(this.raceSession.snapshot().setup?.weather).surfaceWeathering },
    )
  }

  private renderRaceBitmap(bitmap: RaceTrackVisibility['bitmap']): void {
    if (!bitmap || !this.raceCamera || !this.snapshot) return
    const camera = this.cameraView(this.raceCamera, this.raceSession.snapshot().state?.countdown ?? 0)
    const view = {
      centerX: camera.x, centerY: camera.y,
      ...this.logicalCameraViewport(),
      zoom: camera.zoom,
      rotation: camera.rotation ?? raceCameraRotation(this.raceCamera.angle),
      minimumZoom: RACE_CAMERA_TUNING.minimumZoom,
    }
    const bounds = terrainVisibilityWindow(groundViewportBounds(view))
    bitmap.render(view, bounds ?? undefined)
    bitmap.warmVisible()
  }

  private createBridgeLayers(
    geometry: TrackGeometry,
    night: boolean,
    environmentId: NonNullable<AppSnapshot['currentTrack']>['environmentId'],
  ): void {
    const presentation = buildBridgePresentation(geometry)
    const environment = normalizeTrackEnvironmentId(environmentId)
    const bridgeNight = this.raceSession.snapshot().setup?.lighting === 'night'
    const drawBatches = (items: typeof presentation, depth: number, draw: (graphics: Phaser.GameObjects.Graphics, items: typeof presentation) => void): void => {
      for (const batch of chunkBridgePrimitives(items)) {
        const graphics = this.add.graphics().setDepth(depth)
        draw(graphics, batch.items)
        this.bridgeGraphics.push({ graphics, bounds: batch.bounds, primitives: batch.items.length })
      }
    }
    const passes = bridgeRenderPasses(presentation)
    drawBatches(passes.underlay, WORLD_RENDER_DEPTH.structureUnderlay, (graphics, items) =>
      renderBridgeUnderlay(graphics, geometry, bridgeNight, { shadowMode: 'terrain', environment, presentation: items }))
    drawBatches(passes.rampApproach, WORLD_RENDER_DEPTH.structureUnderlay, (graphics, items) =>
      renderBridgeDeck(graphics, geometry, night, { shadowMode: 'terrain', rampApproachGraphics: graphics, environment, presentation: items }))
    drawBatches(passes.deck, WORLD_RENDER_DEPTH.structureDeck, (graphics, items) =>
      renderBridgeDeck(graphics, geometry, night, { shadowMode: 'terrain', rampApproachGraphics: graphics, environment, presentation: items }))
    drawBatches(passes.walls, WORLD_RENDER_DEPTH.structureWall, (graphics, items) =>
      renderBridgeSideWalls(graphics, geometry, night, { shadowMode: 'terrain', environment, presentation: items }))
  }

  private layersReady(): boolean {
    return Boolean(this.vehicleGraphics && this.vehicleShadows && this.upperVehicleGraphics &&
      this.effectGraphics && this.lowerRaceEffects && this.upperRaceEffects && this.snapshot)
  }

  private beginRaceUpdate(benchmark: RacePerformance | undefined): void {
    const runId = this.raceSession.snapshot().runId
    if (runId !== undefined) this.frameDiagnostics?.beginUpdate(runId)
    this.snapshot = this.controller.snapshot()
    benchmark?.beginSimulation()
    this.frameDiagnostics?.beginSimulation()
  }

  override update(_time: number, _deltaMilliseconds: number): void {
    if (!this.layersReady()) return
    const benchmark = this.racePerformance?.beginUpdate()
    this.beginRaceUpdate(benchmark)
    // Physics always uses the real display-frame delta, never the render cap.
    const frameSeconds = Math.max(0, this.game.loop.rawDelta / MILLISECONDS_PER_SECOND)
    const sessionBeforeAdvance = this.raceSession.snapshot()
    const boostPractice = this.advanceRaceSimulation(frameSeconds, sessionBeforeAdvance)
    benchmark?.endSimulation()
    this.frameDiagnostics?.endSimulation()
    // Keep the authoritative 60 Hz simulation independent of presentation.
    const sessionAfterAdvance = this.raceSession.snapshot()
    const presentationSeconds = this.renderFrameSeconds ? this.renderFrameSeconds() : frameSeconds
    if (presentationSeconds === undefined || hideCoveredRacePresentation(this.cameras?.main, this.snapshot, sessionAfterAdvance)) {
      benchmark?.endUpdate()
      this.frameDiagnostics?.endUpdate()
      return
    }
    const race = this.raceSession.presentationState?.() ?? sessionAfterAdvance.state
    if (!race) return
    this.vehicleLayers ??= new RaceVehicleLayers()
    const layers = this.vehicleLayers
    layers.update(race)
    this.updateNearbyFrames(race)
    const cameraRotation = this.renderCameraAndGround(race, layers.player, presentationSeconds)
    this.renderRaceEffects(race, layers, cameraRotation, presentationSeconds, sessionAfterAdvance.playerRecoveryRevision)
    this.renderVehicleLayers(race, layers, boostPractice, _time, cameraRotation)
    const lights = this.renderNightVehicleLights(race, layers)
    this.updateWeather(race, cameraRotation, presentationSeconds, lights)
    benchmark?.endUpdate()
    this.frameDiagnostics?.endUpdate()
    this.recordFramePresentation(cameraRotation)
  }

  private updateNearbyFrames(race: RaceState): void {
    this.nearbyFrames = this.raceSession.nearbyGhosts?.().map(pose => ({
      pose, raised: pose.structureRunId !== null || pose.z - race.path.terrainSurface.heightAt(pose) > 10,
    })) ?? []
  }

  private recordFramePresentation(cameraRotation: number): void {
    if (this.frameDiagnostics) {
      const camera = this.cameras.main
      this.frameDiagnostics.recordPresentation([
        camera.scrollX + camera.width / 2, camera.scrollY + camera.height / 2, camera.zoom / this.renderPixelRatio(), cameraRotation,
        this.hillBatches, this.hillPrimitives, this.waterBatches, this.waterPrimitives,
        this.bridgeBatches, this.bridgePrimitives, this.lampBatches,
        ...(this.updateRoadRibbonVisibility?.bitmap?.coverage() ?? EMPTY_BITMAP_COVERAGE),
      ])
    }
  }

  private updateWeather(race: RaceState, rotation: number, deltaSeconds: number, lights: readonly VehicleLightTransform[]): void {
    this.zoneRenderer?.update(race.elapsed * MILLISECONDS_PER_SECOND)
    this.terrainEffects?.render(race.elapsed, rotation)
    this.raceWeather?.render(this.cameras.main, race.elapsed, this.renderPixelRatio(), { rotation, deltaSeconds: race.paused ? 0 : deltaSeconds, lights, vehicles: race.vehicles, running: race.phase === 'running' })
  }

  private renderCameraAndGround(
    race: RaceState,
    player: RaceVehicle | undefined,
    frameSeconds: number,
  ): number {
    const snapshot = this.snapshot
    if (!snapshot) return 0
    const nextCheckpoint = player ? race.timingGates?.[player.nextSector - 1] : undefined
    if (nextCheckpoint !== this.renderedNextCheckpoint) {
      this.renderedNextCheckpoint = nextCheckpoint
      for (const gate of this.checkpointGraphics) gate.setActive(gate.index === nextCheckpoint)
    }
    let cameraRotation = 0
    if (player && this.raceCamera) {
      this.raceCamera = advanceRaceCamera(
        this.raceCamera,
        race.cameraHints,
        {
          dynamicZoom: snapshot.preferences.dynamicZoomEnabled,
          comfortMode: snapshot.preferences.comfortCameraEnabled === true,
          steering: this.controls.snapshot().steering,
          viewport: this.logicalCameraViewport(),
        },
        Math.min(0.033, frameSeconds),
      )
      const view = this.cameraView(this.raceCamera, race.countdown, player)
      this.cameras.main.centerOn(view.x + this.raceCamera.shake.x, view.y + this.raceCamera.shake.y)
      this.cameras.main.setZoom(view.zoom * this.renderPixelRatio())
      cameraRotation = view.rotation ?? raceCameraRotation(this.raceCamera.angle)
      this.cameras.main.setRotation(cameraRotation)
    }
    this.frameDiagnostics?.beginGround()
    this.renderGroundPresentation(this.raceSession.snapshot().setup?.lighting === 'night', cameraRotation)
    this.frameDiagnostics?.endGround()
    return cameraRotation
  }

  private beginVehicleFrame(race: RaceState, frameSeconds: number): void {
    const elapsed = race.paused ? 0 : frameSeconds
    this.topperSprites?.beginFrame(elapsed, race.vehicles, this.nearbyFrames)
    this.vehicleSprites?.beginFrame(elapsed, race.phase === 'running' && !race.paused)
  }

  private renderRaceEffects(race: RaceState, layers: RaceVehicleLayers, cameraRotation: number, frameSeconds: number,
    playerRecovery: number | undefined): void {
    const { vehicleGraphics, upperVehicleGraphics, effectGraphics, lowerRaceEffects, upperRaceEffects } = this
    if (!vehicleGraphics || !upperVehicleGraphics || !effectGraphics || !lowerRaceEffects || !upperRaceEffects) return
    vehicleGraphics.clear()
    upperVehicleGraphics.clear()
    this.beginVehicleFrame(race, frameSeconds)
    effectGraphics.clear()
    const [ground, bridge] = this.raceEffectLayers
    this.nativeParticles?.render(race.effects, race.elapsed, ground.tireColors)
    lowerRaceEffects.clear()
    upperRaceEffects.clear()
    renderRaceEffects(lowerRaceEffects, race.effects, ground, this.effectViewport)
    renderRaceEffects(upperRaceEffects, race.effects, bridge, this.effectViewport)
    this.renderNearbyTireEffects(race, lowerRaceEffects, upperRaceEffects)
    const { player, playerRaised } = layers
    this.lightTrails?.render({ race, player, playerRaised, nearby: this.nearbyFrames, artwork: this.vehicleSprites, playerRecovery })
    const restart = manualRecoverySignal(race)
    if (!player || !restart) return
    // Counter-rotate and scale to keep the local signal upright and legible.
    const camera = this.cameras.main
    effectGraphics.save()
    effectGraphics.translateCanvas(player.x, player.y)
    effectGraphics.rotateCanvas(-cameraRotation)
    effectGraphics.scaleCanvas(this.renderPixelRatio() / camera.zoom, this.renderPixelRatio() / camera.zoom)
    effectGraphics.fillStyle(0x101820, 0.9 * restart.alpha)
    effectGraphics.fillRoundedRect(-24, -54, 48, 22, 8)
    effectGraphics.fillStyle(restart.color, restart.alpha)
    effectGraphics.fillCircle(0, -46, 5)
    effectGraphics.fillStyle(0xffffff, 0.18 * restart.alpha)
    effectGraphics.fillRect(-17, -38, 34, 3)
    effectGraphics.fillStyle(restart.color, restart.alpha)
    effectGraphics.fillRect(-17, -38, 34 * restart.progress, 3)
    effectGraphics.restore()
  }

  private renderNearbyTireEffects(race: RaceState, lower: Phaser.GameObjects.Graphics, upper: Phaser.GameObjects.Graphics): void {
    if (!this.nearbyTires) return
    const births = this.nearbyTires.advance(this.nearbyFrames, race.tick, race.phase === 'running' && !race.paused)
    this.nativeParticles?.renderNearbySmoke(births)
    const marks = MAX_RENDERED_SKIDS - race.effects.skids.length
    const limit = this.snapshot?.preferences.graphicsQuality === 'low' ? LOW_RENDERED_PARTICLES : MAX_RENDERED_PARTICLES
    const smoke = this.nativeParticles ? 0 : limit - race.effects.particles.length
    this.nearbyTires.draw(lower, { raised: false, marks, smoke, viewport: this.effectViewport })
    this.nearbyTires.draw(upper, { raised: true, marks, smoke, viewport: this.effectViewport })
  }

  private renderVehicleLayers(
    race: RaceState,
    layers: RaceVehicleLayers,
    boostPractice: boolean,
    time: number,
    cameraRotation: number,
  ): void {
    const snapshot = this.snapshot
    if (!snapshot) return
    const { vehicleGraphics, vehicleShadows, upperVehicleGraphics } = this
    if (!vehicleGraphics || !vehicleShadows || !upperVehicleGraphics) return
    const { player, playerRaised } = layers
    renderVehicleShadows(vehicleShadows, layers.visible, race.path, this.raceSession.snapshot().setup?.lighting === 'night', this.effectViewport)
    this.renderBoostPracticeFlames(race, player, boostPractice, playerRaised)
    const bodyView = { playerSkin: this.vehicleSprites?.playerSkinId, viewport: this.effectViewport }
    renderVehicles(vehicleGraphics, layers.lower, race.path, this.vehicleSprites, bodyView)
    renderVehicles(upperVehicleGraphics, layers.upper, race.path, this.vehicleSprites, bodyView)
    this.renderMissedCheckpointIndicator(race, player, time)
    if (player) {
      this.topperSprites?.draw(playerRaised ? upperVehicleGraphics : vehicleGraphics, player,
        vehicleScaleOnPath(player, race.path), cameraRotation, snapshot.preferences.playerIdentity ?? DEFAULT_PLAYER_IDENTITY)
    }
    this.renderGhostVehicles(race, upperVehicleGraphics, vehicleGraphics, cameraRotation)
    vehicleShadows.endFrame()
    this.finishVehicleFrame(race, player, playerRaised, upperVehicleGraphics)
  }

  private finishVehicleFrame(race: RaceState, player: RaceVehicle | undefined, playerRaised: boolean,
    upperVehicleGraphics: Phaser.GameObjects.Graphics): void {
    this.topperSprites?.endFrame()
    this.vehicleSprites?.endFrame()
    if (player && !playerRaised && (this.isCoveredByBridgeDeck?.(player) || this.zoneRenderer?.covers(player) || this.propCover?.(player))) {
      renderCoveredPlayerOutline(upperVehicleGraphics, player, vehicleScaleOnPath(player, race.path))
    }
    this.frameDiagnostics?.endVehicles()
  }

  private renderBoostPracticeFlames(
    race: RaceState,
    player: RaceVehicle | undefined,
    boostPractice: boolean,
    playerRaised: boolean,
  ): void {
    if (!boostPractice || !player) return
    const snapshot = this.snapshot
    if (!snapshot) return
    const graphics = playerRaised ? this.upperVehicleGraphics : this.vehicleGraphics
    const supportHeight = race.path.roadSurface.at(player.pathIndex, player).height
    if (graphics) renderBoostFlames(graphics, player,
      TOPPER_COLORS[snapshot.preferences.playerIdentity?.color ?? 'cyan'],
      0.5 + 0.5 * Math.sin(race.elapsed * BOOST_FLAME_PULSE_RADIANS_PER_SECOND), Math.max(0, player.z - supportHeight))
  }

  private renderMissedCheckpointIndicator(race: RaceState, player: RaceVehicle | undefined, time: number): void {
    if (!player || !race.missedCheckpoint || race.phase !== 'running' || race.paused) return
    const target = race.missedCheckpoint.position
    const angle = Math.atan2(target.y - player.y, target.x - player.x)
    const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches
    const alpha = reducedMotion ? 0.8 : 0.55 + 0.3 * Math.sin(time / 150)
    const graphics = this.upperVehicleGraphics
    if (!graphics) return
    graphics.lineStyle(4, 0xff4054, alpha)
    graphics.strokeCircle(player.x, player.y, 25)
    const x = player.x + Math.cos(angle) * 46
    const y = player.y + Math.sin(angle) * 46
    graphics.fillStyle(0xff4054, 0.95)
    graphics.fillTriangle(x + Math.cos(angle) * 12, y + Math.sin(angle) * 12,
      x + Math.cos(angle + 2.4) * 10, y + Math.sin(angle + 2.4) * 10,
      x + Math.cos(angle - 2.4) * 10, y + Math.sin(angle - 2.4) * 10)
  }

  private renderGhostVehicles(
    race: RaceState,
    upperGraphics: Phaser.GameObjects.Graphics,
    lowerGraphics: Phaser.GameObjects.Graphics,
    cameraRotation: number,
  ): void {
    const replayGhost = this.snapshot?.preferences.showGhost === false ? null : this.raceSession.presentationGhost?.(race.elapsed) ?? this.raceSession.snapshot().ghost
    if (replayGhost) {
      const raised = replayGhost.structureRunId !== null || replayGhost.z - race.path.terrainSurface.heightAt(replayGhost) > 10
      renderGhostVehicle(raised ? upperGraphics : lowerGraphics, replayGhost, this.vehicleSprites)
    }
    for (const { pose: rival, raised } of this.nearbyFrames) {
      const graphics = raised ? upperGraphics : lowerGraphics
      renderNearbyVehicle(graphics, rival, this.vehicleSprites, this.vehicleShadows, raised)
      const scale = elevationVisualScale(rival.z)
      this.topperSprites?.draw(graphics, rival, { x: scale, y: scale }, cameraRotation,
        rival.identity ?? DEFAULT_PLAYER_IDENTITY)
    }
  }

  private renderNightVehicleLights(race: RaceState, layers: RaceVehicleLayers): readonly VehicleLightTransform[] {
    if (this.raceSession.snapshot().setup?.lighting !== 'night' || !this.vehicleLights) return []
    const visibleVehicles = layers.visible
    const lights = visibleVehicles.map(vehicle =>
      transformVehicleLights(vehicle.car, vehicle, vehicle.braking, vehicleScaleOnPath(vehicle, race.path), vehicle.player ? this.vehicleSprites?.playerSkinId : undefined))
    const playerIndex = visibleVehicles.findIndex(vehicle => vehicle.player)
    const player = visibleVehicles[playerIndex]
    const blockers = player && this.snapshot?.preferences.graphicsQuality !== 'low' &&
      this.game.renderer.type === Phaser.WEBGL
      ? this.headlightBlockers(race, player, layers.playerLayer) : []
    this.nightBeamRenderer?.render(lights, playerIndex, blockers)
    // Streetlamp halos are static and already present in the culled batches.
    this.vehicleLights.render(lights)
    return lights
  }

  private headlightBlockers(race: RaceState, player: RaceVehicle, vehicles: readonly RaceVehicle[]) {
    return vehicles.filter(vehicle => !vehicle.player && Math.abs(vehicle.z - player.z) < 8).map(vehicle => {
      const bounds = vehicleBitmapBounds(vehicle.car)
      const scale = vehicleScaleOnPath(vehicle, race.path)
      const offset = (bounds.x + bounds.width / 2) * scale.x
      return {
        x: vehicle.x + Math.cos(vehicle.angle) * offset,
        y: vehicle.y + Math.sin(vehicle.angle) * offset,
        angle: vehicle.angle,
        halfLength: bounds.width * scale.x / 2,
        halfWidth: bounds.height * scale.y / 2,
      }
    })
  }

  private countdownDelta(frameSeconds: number, sessionBeforeAdvance: ReturnType<RaceSessionPort['snapshot']>): number {
    let simulationSeconds = frameSeconds
    if (sessionBeforeAdvance.state?.phase === 'countdown' && sessionBeforeAdvance.setup?.mode !== 'nearby') {
      // Scene creation and the initial GPU submission can consume a whole
      // display interval. Do not charge them against the player's countdown.
      if (this.localCountdownFrame === 'waiting') {
        this.localCountdownFrame = 'submitted'
        this.game.events.once(Phaser.Core.Events.POST_RENDER, this.onLocalCountdownRender)
      }
      // A subsequent stalled frame must not skip an entire visible cue.
      // Keep the normal running delta and the shared Nearby clock untouched.
      simulationSeconds = this.localCountdownFrame === 'presented' ? Math.min(frameSeconds, 0.1) : 0
    }
    return simulationSeconds
  }

  private advanceRaceSimulation(
    frameSeconds: number,
    sessionBeforeAdvance: ReturnType<RaceSessionPort['snapshot']>,
  ): boolean {
    const snapshot = this.snapshot
    if (!snapshot) return false
    const simulationSeconds = this.countdownDelta(frameSeconds, sessionBeforeAdvance)
    const boostPractice = sessionBeforeAdvance.setup?.mode === 'boost-practice'
    const boostInputOpen = boostPractice && !snapshot.paused &&
      !sessionBeforeAdvance.state?.paused && sessionBeforeAdvance.state?.phase === 'running'
    if (!boostInputOpen) {
      this.boostRequestPending = false
      this.controls.consumeBoostRequest()
    } else if (this.controls.consumeBoostRequest()) {
      this.boostRequestPending = true
    }
    const input = snapshot.paused
      ? { steering: 0, throttle: 0, braking: false }
      : inputForPedals(this.controls.snapshot(), snapshot.preferences.pedalMode)
    this.raceSession.advance(
      simulationSeconds,
      boostInputOpen ? { ...input, boostRequested: this.boostRequestPending } : input,
    )
    const sessionAfterAdvance = this.raceSession.snapshot()
    if (this.boostRequestPending && sessionAfterAdvance.state && sessionBeforeAdvance.state &&
      sessionAfterAdvance.state.tick > sessionBeforeAdvance.state.tick) {
      this.boostRequestPending = false
    }
    return boostPractice
  }

  private logicalCameraViewport(): { width: number; height: number } {
    return {
      width: this.cameras.main.width / this.renderPixelRatio(),
      height: this.cameras.main.height / this.renderPixelRatio(),
    }
  }

  private cameraView(camera: RaceCameraState, countdown: number, player: Vector2 = camera) {
    const preferences = this.snapshot?.preferences
    const preview = this.snapshot?.editorTestDrive
    const view: EditorCamera & { rotation?: number } = raceCameraView(camera, player, {
      ...this.logicalCameraViewport(),
      dynamicZoom: preferences?.dynamicZoomEnabled === true,
      comfortMode: preferences?.comfortCameraEnabled === true,
      reducedMotion: this.reducedMotion,
      countdown: preview ? 0 : countdown,
    })
    if (!preview || countdown <= 0 || !this.editorCamera || !allowDriveApproach(preferences, this.reducedMotion)) return view
    return driveApproach(this.editorCamera(), player, view, raceCameraRotation(camera.angle), 1 - countdown)
  }

  private updateTerrainVisibility(viewport: WorldBounds): void {
    this.updateTerrainChunkVisibility(viewport)
    const nextStaticWindow = terrainVisibilityWindow(viewport, this.staticGraphicsVisibilityBounds)
    if (nextStaticWindow) this.updateStaticTerrainVisibility(nextStaticWindow)
  }

  private updateStaticTerrainVisibility(window: WorldBounds): void {
    this.staticGraphicsVisibilityBounds = window
    this.terrainEffects?.updateWindow(window)
    this.zoneRenderer?.updateWindow(window)
    this.bridgeBatches = this.bridgePrimitives = 0
    updateVisibleGraphics(this.checkpointGraphics, bounds => terrainChunkVisible(bounds, window))
    collectNearbyBatches(this.lampGraphics, window, this.nearbyLamps)
    for (const { graphics, bounds, primitives } of this.bridgeGraphics) {
      const visible = terrainChunkVisible(bounds, window)
      if (graphics.visible !== visible) graphics.setVisible(visible)
      if (visible) { this.bridgeBatches++; this.bridgePrimitives += primitives }
    }
  }

  private updateTerrainChunkVisibility(viewport: WorldBounds): void {
    if (!this.terrainChunks.length) return
    const next = terrainVisibilityWindow(viewport, this.terrainVisibilityBounds)
    if (!next) return
    this.terrainVisibilityBounds = next
    this.hillBatches = this.hillPrimitives = this.waterBatches = this.waterPrimitives = 0
    for (const { graphics, bounds, hill, primitives } of this.terrainChunks) {
      const visible = terrainChunkVisible(bounds, next)
      if (graphics.visible !== visible) graphics.setVisible(visible)
      if (!visible) continue
      if (hill) { this.hillBatches++; this.hillPrimitives += primitives }
      else { this.waterBatches++; this.waterPrimitives += primitives }
    }
  }

  private renderGroundPresentation(night: boolean, rotation = 0): void {
    const camera = this.cameras.main
    const snapshot = this.snapshot
    if (!snapshot?.currentTrack) return
    const track = snapshot.currentTrack
    const pixelRatio = this.renderPixelRatio()
    const view = {
      centerX: camera.scrollX + camera.width / 2,
      centerY: camera.scrollY + camera.height / 2,
      width: camera.width / pixelRatio,
      height: camera.height / pixelRatio,
      zoom: camera.zoom / pixelRatio,
      rotation,
      minimumZoom: RACE_CAMERA_TUNING.minimumZoom,
    }
    const environmentId = normalizeTrackEnvironmentId(track.environmentId)
    this.groundRenderer?.render(view, night, environmentId, snapshot.preferences?.graphicsQuality === 'low', activeTexturePaint(track))
    const viewport = groundViewportBounds(view)
    this.effectViewport = viewport
    this.updateTerrainVisibility(viewport)
    const inView = raceBoundsVisibility(view)
    updateVisibleGraphics(this.turnSignGraphics, inView)
    this.lampBatches = updateVisibleGraphics(this.nearbyLamps, inView)
    this.zoneRenderer?.cullChunks(inView)
    this.renderRoadWindow(view, viewport, inView)
    this.projectTrees?.(view)
    this.environmentSceneryRenderer?.render(view, environmentId, track.scenery ?? EMPTY_SCENERY, night)
  }

  private renderRoadWindow(view: GroundViewport, viewport: WorldBounds, inView: ReturnType<typeof raceBoundsVisibility>): void {
    const road = this.updateRoadRibbonVisibility
    if (!road) return
    const next = terrainVisibilityWindow(viewport, this.roadVisibilityBounds)
    if (next) {
      this.roadVisibilityBounds = next
      road(view, next, inView)
    } else road.refresh?.(view, this.roadVisibilityBounds, inView)
  }

  private readonly onKeyDown = (event: KeyboardEvent): void => {
    if (event.repeat) return
    if (event.key === 'Escape') {
      this.controller.dispatch({ type: this.controller.snapshot().editorTestDrive ? 'exit-editor-test-drive' : 'pause-race' })
      return
    }
    if (event.key.toLowerCase() === 'r') {
      if (this.controller.snapshot().paused || !canRequestManualRecovery(this.raceSession.snapshot())) return
      this.controls.reset()
      this.boostRequestPending = false
      this.raceSession.resetPlayer()
      return
    }
    const race = this.raceSession.snapshot().state
    if (race?.paused || race?.phase === 'finished' || this.controller.snapshot().paused) return
    this.controls.setKeyboard(event.key, true)
  }
  private readonly onKeyUp = (event: KeyboardEvent): void => {
    this.controls.setKeyboard(event.key, false)
  }
  private readonly onBlur = (): void => {
    this.controls.reset()
    this.boostRequestPending = false
    this.nearbyTires?.breakContinuity()
    this.lightTrails?.breakContinuity()
  }
  private readonly onVisibility = (): void => {
    if (document.hidden) this.onBlur()
  }

  private dispose(): void {
    if (this.localCountdownFrame === 'submitted') {
      this.game.events.off(Phaser.Core.Events.POST_RENDER, this.onLocalCountdownRender)
    }
    this.localCountdownFrame = 'waiting'
    this.nativeParticles?.destroy()
    this.nativeParticles = undefined
    this.nearbyTires = undefined
    this.nearbyFrames = []
    this.raceEffectLayers = DEFAULT_EFFECT_LAYERS
    delete this.lowerRaceEffects
    delete this.upperRaceEffects
    this.frameDiagnostics?.endRace()
    this.controls.reset()
    this.boostRequestPending = false
    this.pointerBinding?.destroy()
    this.pointerBinding = undefined
    window.removeEventListener('keydown', this.onKeyDown)
    window.removeEventListener('keyup', this.onKeyUp)
    window.removeEventListener('blur', this.onBlur)
    document.removeEventListener('visibilitychange', this.onVisibility)
    this.disposeRendering()
  }

  private disposeVehicles(): void {
    this.lightTrails?.destroy()
    this.lightTrails = undefined
    this.topperSprites?.destroy()
    this.topperSprites = undefined
    this.vehicleSprites?.destroy()
    this.vehicleSprites = undefined
    this.vehicleShadows?.destroy()
    this.vehicleShadows = undefined
    this.vehicleLights?.destroy()
    this.vehicleLights = undefined
    this.nightBeamRenderer?.destroy()
    this.nightBeamRenderer = undefined
  }

  private disposeRendering(): void {
    this.disposeVehicles()
    this.terrainChunks = []
    this.hillBatches = this.hillPrimitives = this.waterBatches = this.waterPrimitives = 0
    this.bridgeBatches = this.bridgePrimitives = this.lampBatches = 0
    this.terrainVisibilityBounds = undefined
    this.effectViewport = undefined
    this.vehicleLayers = undefined
    this.roadVisibilityBounds = undefined
    this.staticGraphicsVisibilityBounds = undefined
    this.lampGraphics = []
    this.nearbyLamps.length = 0
    this.turnSignGraphics = []
    this.checkpointGraphics = []
    this.bridgeGraphics = []
    this.groundRenderer?.destroy()
    this.groundRenderer = undefined
    this.zoneRenderer?.destroy()
    this.propCover = undefined
    this.zoneRenderer = undefined
    this.projectTrees = undefined
    this.environmentSceneryRenderer?.destroy()
    this.environmentSceneryRenderer = undefined
    this.terrainEffects?.destroy()
    this.terrainEffects = undefined
    this.raceWeather?.destroy()
    this.raceWeather = undefined
    this.updateRoadRibbonVisibility = undefined
    this.raceCamera = undefined
    this.isCoveredByBridgeDeck = undefined
  }
}
