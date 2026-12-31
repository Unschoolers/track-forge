import { editorFitViewport } from '@/phaser/camera/editorFitViewport'
import { DriftEditorLayer, driftRoadGesture } from '@/phaser/rendering/driftEditorLayer'
import { driftParkingTile } from '@/phaser/rendering/driftGround'
import { arcadeEditorChanged, arcadeFramingPoints, arcadeInputFor, drawArcadeEditor } from '@/phaser/rendering/arcadeEditor'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { DRIFT_ZONE_ROAD_CLEARANCE } from '@/presentation/environments/zonePlacementConstraints'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { editorIssues, openStrokeHint } from '@/application/editor/editorIssues'
import { renderEditorIssues } from '@/phaser/rendering/editorIssues'
import type { SceneControllerPort } from '@/phaser/sceneControllerPort'
import { renderSplitPreview, renderSplitDrag, renderJunctions, syncSplitStatus } from '@/phaser/rendering/splitPreview'
import { isSceneryRotationPreviewOnly } from '@/application/editor/sceneryRotationPreview'
import { TREE_SIZE, sceneryScale } from '@/domain/track/sceneryTransform'
import Phaser from 'phaser'
import { normalizeEditorSceneryChoice, type AppSnapshot } from '@/application/appState'
import type { Unsubscribe } from '@/application/eventBus'
import { DEFAULT_TERRAIN_BRUSH_RADIUS } from '@/domain/config'
import { zoneBrushForEnvironment } from '@/domain/editor/zoneBrush'
import { groundViewportBounds, type GroundViewport } from '@/presentation/environments/groundTexture'
import { EditorZoneLayer } from '@/phaser/rendering/zoneSceneLayer'
import { DEFAULT_TEXTURE_BRUSH } from '@/domain/track/texturePaint'
import { listenToEditorCanvas, routeEditorCanvasPointer } from '@/phaser/input/editorCanvasPointer'
import { renderTextureBrushCursor, renderZoneMask, zoneMaskSelection } from '@/phaser/rendering/textureBrushCursor'
import type { TerrainCell, TrackId, Tree } from '@/domain/model'
import {
  renderEditorGrid,
  renderEditorOverlay,
  renderRoadPointPreview,
} from '@/phaser/rendering/editorRenderer'
import {
  renderTrackGeometryBase,
  renderTrackStartGridPreview,
  renderRecoveryCheckpoints,
} from '@/phaser/rendering/trackRenderer'
import {
  renderBridgeDeck,
  renderBridgeSideWalls,
  renderBridgeUnderlay,
} from '@/phaser/rendering/bridgeRenderer'
import type { TrackGeometryService } from '@/domain/track/trackGeometryService'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { previewRoadPointMove } from '@/domain/track/pathBuilder'
import type { TerrainSurface } from '@/domain/terrain/terrainSurface'
import { resolveRecoveryCheckpoints } from '@/domain/track/recoveryCheckpoints'
import {
  EditorInputController, usesGroundBrush,
  type EditorCamera,
  type PointerSample,
  type TerrainImpactPreview,
} from '@/phaser/input/editorInput'
import { applyEditorCameraAction, editorScreenToWorld, revealEditorSelection, type EditorViewport } from '@/phaser/camera/editorCamera'
import { destroyTreeSprites, renderTrees } from '@/phaser/rendering/treeRenderer'
import {
  renderTerrainImpactPreview,
  renderTerrainPreview,
} from '@/phaser/rendering/terrainRenderer'
import { terrainDetailForView } from '@/phaser/rendering/terrainDetail'
import { EditorTerrainPresentation } from '@/phaser/rendering/editorTerrainPresentation'
import {
  buildLampPosts,
  renderLampPosts,
} from '@/phaser/rendering/lampPostRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'
import { ROAD_MARKINGS_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'
import { getTrackEnvironment } from '@/presentation/environments'
import { editorDecorationPalette } from '@/presentation/environments/zones'
import { raceTreeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { SceneryRenderer } from '@/phaser/rendering/sceneryRenderer'
import { EditorWorldRaster } from '@/phaser/rendering/editorWorldRaster'
import { terrainBrushKindForMode } from '@/domain/editor/terrainBrush'
import {
  editorPointerRenderChanges,
  gestureChanged,
  editorSnapshotRenderChanges,
  editorTreeRenderRequired,
  treePreviewRenderRequired,
  terrainPreviewCompileRequired,
  type EditorRenderChanges,
  type EditorRenderState,
} from '@/phaser/rendering/editorRenderInvalidation'
import {
  buildTerrainPreviewRegions,
  buildTerrainPreviewRoadSegments,
  type TerrainPreviewBounds,
  type TerrainPreviewRoadSegment,
} from '@/phaser/rendering/terrainPreview'

interface TerrainPreviewImpact {
  readonly surface: TerrainSurface
  readonly roadSegments: readonly TerrainPreviewRoadSegment[]
  readonly bounds: TerrainPreviewBounds
}

export type { SceneControllerPort } from '@/phaser/sceneControllerPort'

function collectTerrainPreviewCells(regions: ReturnType<typeof buildTerrainPreviewRegions>): Map<string, TerrainCell> {
  const cells = new Map<string, TerrainCell>()
  for (const region of regions) {
    for (const cell of region.terrain.cells) cells.set(`${cell.column}:${cell.row}`, cell)
  }
  return cells
}

const RASTER_THRESHOLD = { cells: 1_600, samples: 2_200 }

function needsRoadRaster({ path }: TrackGeometry): boolean {
  return (path.terrainSurface.authoredCellCount ?? 0) >= RASTER_THRESHOLD.cells ||
    path.points.length >= RASTER_THRESHOLD.samples
}

export class EditorScene extends Phaser.Scene {
  private driftLayer: DriftEditorLayer | undefined
  private readonly zones = new EditorZoneLayer(this, () => this.trackGeometry(), () => this.driftLayer ? DRIFT_ZONE_ROAD_CLEARANCE : undefined)
  private groundRenderer: GroundTextureRenderer | undefined
  private environmentSceneryRenderer: SceneryRenderer | undefined
  private gridGraphics?: Phaser.GameObjects.Graphics
  private terrainGraphics?: Phaser.GameObjects.Graphics
  private sceneryGraphics?: Phaser.GameObjects.Graphics
  private treeCanopyGraphics?: Phaser.GameObjects.Graphics
  private treePreviewGraphics?: Phaser.GameObjects.Graphics
  private treePreviewCanopyGraphics?: Phaser.GameObjects.Graphics
  private renderedTreePreviewIndex: number | undefined
  private trackGraphics?: Phaser.GameObjects.Graphics
  private roadMarkingGraphics?: Phaser.GameObjects.Graphics
  private terrainPresentation: EditorTerrainPresentation | undefined
  private structureUnderlayGraphics?: Phaser.GameObjects.Graphics
  private structureDeckGraphics?: Phaser.GameObjects.Graphics
  private structureWallGraphics?: Phaser.GameObjects.Graphics
  private lampGraphics?: Phaser.GameObjects.Graphics
  private terrainPreviewGraphics?: Phaser.GameObjects.Graphics
  private overlayGraphics?: Phaser.GameObjects.Graphics
  private roadPreviewGraphics?: Phaser.GameObjects.Graphics
  private lastRoadPreview: ReturnType<EditorInputController['roadPointPreview']>
  private lastRoadPreviewZoom = 0
  private editorInput: EditorInputController | undefined
  private pointerListeners: AbortController | undefined
  private currentSnapshot: AppSnapshot | undefined
  private currentRenderState: EditorRenderState | undefined
  private readonly editorCamera: EditorCamera = { x: 0, y: 0, zoom: 1 }
  private cameraTrackId: TrackId | undefined
  private lastCameraRequest = -1
  private worldRenderPending = false
  private overlayRenderPending = false
  private lastOverlayZoom = 0
  private previewRenderPending = false
  private sceneryRotationRenderPending = false
  private revealSceneryPending = false
  private compiledTerrainPreviewRevision: number | undefined
  private terrainPreviewImpacts: readonly TerrainPreviewImpact[] = []
  private roadRaster: EditorWorldRaster | undefined
  private bitmapRoadRaster: EditorWorldRaster | undefined
  private adaptiveRoadVisible = false
  private bitmapMarkingRaster: EditorWorldRaster | undefined
  private rasterizeWorld = false
  private unsubscribe: Unsubscribe | undefined

  constructor(
    private readonly controller: SceneControllerPort,
    private readonly geometry: TrackGeometryService,
    private readonly pixelRatio: () => number = () => 1,
  ) {
    super({ key: 'EditorScene' })
  }

  private createRenderResources(): void {
    this.gridGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.editorGrid)
    this.roadPreviewGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.editorOverlay + 1)
    this.groundRenderer = new GroundTextureRenderer(this, true)
    this.environmentSceneryRenderer = new SceneryRenderer(this.add.graphics().setDepth(WORLD_RENDER_DEPTH.environmentScenery))
    this.sceneryGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery)
    this.treeCanopyGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery + 0.01)
    this.treePreviewGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery)
    this.treePreviewCanopyGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.scenery + 0.01)
    this.terrainPreviewGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.terrainPreview)
    this.overlayGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.editorOverlay)
    if (this.currentSnapshot?.driftEditor) {
      this.driftLayer = new DriftEditorLayer(this)
      this.cameraTrackId = undefined
      return
    }
    this.terrainGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.terrain)
    this.trackGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.road)
    this.roadMarkingGraphics = this.add.graphics().setDepth(ROAD_MARKINGS_DEPTH)
    this.structureUnderlayGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.structureUnderlay)
    this.structureDeckGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.structureDeck)
    this.structureWallGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.structureWall)
    this.lampGraphics = this.add.graphics().setDepth(WORLD_RENDER_DEPTH.lamp)
    this.terrainPresentation = new EditorTerrainPresentation(this, this.terrainGraphics, WORLD_RENDER_DEPTH.terrain)
    const decorations = [this.roadMarkingGraphics, this.structureUnderlayGraphics,
      this.structureDeckGraphics, this.structureWallGraphics, this.lampGraphics]
    this.roadRaster = new EditorWorldRaster(this, [this.trackGraphics, ...decorations], WORLD_RENDER_DEPTH.road)
    // Meadow bitmap sprites sit between the road base and markings. Separate
    // captures preserve painter order even on very large editor tracks.
    this.bitmapRoadRaster = new EditorWorldRaster(this, [this.trackGraphics], WORLD_RENDER_DEPTH.road)
    this.bitmapMarkingRaster = new EditorWorldRaster(this, decorations, ROAD_MARKINGS_DEPTH)
  }

  create(): void {
    this.currentSnapshot = this.controller.snapshot()
    this.createRenderResources()
    this.editorInput = new EditorInputController({
      camera: this.editorCamera,
      tool: () => this.currentSnapshot?.editorUi.tool ?? 'draw',
      sceneryChoice: () => normalizeEditorSceneryChoice(this.currentSnapshot?.editorUi.sceneryChoice, this.currentSnapshot?.editor.environmentId ?? 'grass'),
      inspectingScenery: () => Boolean(this.currentSnapshot?.editorUi.selectedScenery),
      sceneryVariant: () => this.currentSnapshot?.editorUi.sceneryVariant,
      sceneryCopy: () => this.currentSnapshot?.editorUi.sceneryCopy,
      surface: () => this.currentSnapshot?.editorUi.surface ?? 'street',
      decoration: () => editorDecorationPalette(this.currentSnapshot?.editor, this.currentSnapshot?.editorUi.decoration).brush,
      structure: () =>
        this.currentSnapshot?.editorUi.structure ?? 'overpass',
      zoneBrush: () => zoneBrushForEnvironment(this.currentSnapshot?.editorUi.zoneBrush, this.currentSnapshot?.editor.environmentId ?? 'grass'),
      zoneEditMode: () => Boolean(this.currentSnapshot?.editorUi.zoneEditMode),
      onZoneSelected: target => this.controller.dispatch({ type: 'select-editor-zone', target }),
      textureBrush: () => this.currentSnapshot?.editorUi.textureBrush ?? DEFAULT_TEXTURE_BRUSH,
      terrainBrush: () => this.currentSnapshot
        ? { kind: terrainBrushKindForMode(this.currentSnapshot.editorUi.terrainBrush.mode),
            radius: this.currentSnapshot.editorUi.terrainBrush.radius }
        : { kind: 'hill' as const, radius: DEFAULT_TERRAIN_BRUSH_RADIUS },
      editor: () => this.currentSnapshot?.editor ?? this.controller.snapshot().editor,
      arcade: () => arcadeInputFor(this.controller, () => this.trackGeometry()),
      path: () => this.trackGeometry().path,
      polygonContains: (point, polygon) => Phaser.Geom.Polygon.Contains(
        new Phaser.Geom.Polygon([...polygon]), point.x, point.y,
      ),
      worldPoint: pointer => editorScreenToWorld(pointer, this.editorCamera, this.viewport()),
      dispatch: (command) =>
        this.controller.dispatch({ type: 'editor', command }),
      viewport: () => this.viewport(),
      onCameraChanged: () => {
        this.applyCamera()
        if (this.lastOverlayZoom !== this.editorCamera.zoom) this.overlayRenderPending = true
        this.refreshTerrainForCamera()
        this.renderGridPresentation()
      },
      onCrossingSelected: (key) =>
        this.controller.dispatch({
          type: 'select-editor-crossing',
          key,
        }),
      onPointSelected: (index) =>
        this.controller.dispatch({
          type: 'select-editor-point',
          index,
        }),
      onScenerySelected: (target) => this.controller.dispatch({ type: 'select-editor-scenery', target }),
      onRejected: (rejection) =>
        this.controller.dispatch({
          type: 'report-editor-rejection',
          rejection,
        }),
    })
    this.renderSnapshot(this.currentSnapshot)
    this.unsubscribe = this.controller.subscribe(snapshot => {
      // A transient race has its own track identity. Never reframe the editor for it.
      this.setDrivePreview(Boolean(snapshot.editorTestDrive))
      if (snapshot.mode !== 'editor') return
      // Opening a different race type replaces the scene's road renderer and its caches.
      if (Boolean(snapshot.driftEditor) !== Boolean(this.driftLayer)) {
        this.cameraTrackId = undefined
        this.scene.restart()
      } else this.renderSnapshot(snapshot)
    })

    this.pointerListeners = new AbortController()
    const { signal } = this.pointerListeners
    listenToEditorCanvas(this.game.canvas, signal, this.onPointerEvent)
    window.addEventListener('blur', this.cancelPointerGesture, { signal })
    this.input.on('wheel', this.onWheel, this)
    this.scale.on(Phaser.Scale.Events.RESIZE, this.onEditorResize, this)
    this.game.renderer?.on(Phaser.Renderer.Events.RESTORE_WEBGL, this.invalidateRasters)
    this.events.on(Phaser.Scenes.Events.SLEEP, this.suspendZonePresentation)
    this.events.once(Phaser.Scenes.Events.SHUTDOWN, this.dispose, this)
  }

  setDrivePreview(active: boolean): void {
    this.overlayGraphics?.setVisible(!active)
    this.gridGraphics?.setVisible(!active)
    this.terrainPreviewGraphics?.setVisible(!active)
  }

  /** Logical coordinates shared by car placement and gameplay QA. */
  cameraSnapshot(): EditorCamera {
    return {
      x: this.editorCamera.x,
      y: this.editorCamera.y,
      zoom: this.editorCamera.zoom,
    }
  }

  override update(): void {
    if (this.revealSceneryPending) this.revealScenery()
    const { width, height } = this.viewport()
    const view = { centerX: this.editorCamera.x, centerY: this.editorCamera.y, width, height, zoom: this.editorCamera.zoom, rotation: 0 }
    if (this.currentSnapshot) this.driftLayer?.render(this.currentSnapshot, view)
    this.renderPendingGeometry()
    const snapshot = this.currentSnapshot
    if (snapshot && !this.currentRenderState?.roadDrag && !(this.driftLayer && driftRoadGesture(snapshot.editor))) this.zones.render(snapshot, view)
    this.renderRoadDragPreview()
    this.terrainPresentation?.renderRaster(this.editorCamera, width, height, this.rasterizeWorld)
    this.terrainPresentation?.renderBitmap(view)
    this.renderRoadRasters(width, height)
    this.renderGroundPresentation()
    this.renderSceneryPresentation(this.sceneryRotationRenderPending)
    if (!this.previewRenderPending) return
    this.previewRenderPending = false
    this.renderBrushPreview(view)
  }

  private renderRoadRasters(width: number, height: number): void {
    const adaptive = this.terrainPresentation?.hasReadyRoadWindow(this.currentSnapshot?.editor.environmentId) === true
    if (!adaptive && this.adaptiveRoadVisible) this.trackGraphics?.setVisible(true)
    this.renderSceneRoadRasters(width, height, adaptive)
    if (adaptive && this.trackGraphics?.visible) this.trackGraphics.setVisible(false)
    this.adaptiveRoadVisible = adaptive
  }

  private renderSceneRoadRasters(width: number, height: number, adaptive: boolean): void {
    const { editorCamera, rasterizeWorld } = this
    const bitmap = this.terrainPresentation?.hasRoadLayers() === true
    const rasterizeBitmaps = bitmap && rasterizeWorld
    if (bitmap) this.roadRaster?.render(editorCamera, width, height, false)
    this.bitmapRoadRaster?.render(editorCamera, width, height, rasterizeBitmaps && !adaptive)
    this.bitmapMarkingRaster?.render(editorCamera, width, height, rasterizeBitmaps)
    if (!bitmap) this.roadRaster?.render(editorCamera, width, height, rasterizeWorld && !this.currentRenderState?.roadDrag)
  }

  private readonly onPointerEvent = (event: PointerEvent): void => {
    if (this.controller.snapshot().mode !== 'editor') return
    const input = this.editorInput
    if (!input) return
    const previousPreview = input.sceneryPreview()
    const canStart = this.currentSnapshot?.overlay.type === 'none'
    const paintTool = usesGroundBrush(this.currentSnapshot?.editorUi.tool)
    if (!routeEditorCanvasPointer(this.game.canvas, event, {
      input, sample: event => this.pointerSample(event), canStart, canHover: canStart && paintTool,
    })) return
    if (paintTool) {
      this.previewRenderPending = true
      return
    }
    this.renderPointer(input, previousPreview)
  }

  private renderPointer(input: EditorInputController, previousPreview: ReturnType<EditorInputController['sceneryPreview']>) {
    const changes = this.pointerRenderChanges()
    this.refreshSplitOverlay(input)
    const currentPreview = input.sceneryPreview()
    const movingTree = previousPreview?.type === 'tree' && currentPreview?.type === 'tree'
    this.renderChanges(movingTree ? { ...changes, appearance: false } : changes)
    this.refreshTreePreview(previousPreview)
  }

  private refreshSplitOverlay(input: EditorInputController): void {
    if (this.currentSnapshot?.editorUi.tool === 'split') syncSplitStatus(input, this.controller)
    if (this.currentSnapshot?.editorUi.tool === 'select' && this.currentSnapshot.editor.splits.length) this.overlayRenderPending = true
  }

  private readonly cancelPointerGesture = (): void => {
    if (!this.sys.isActive()) return
    const changes = this.pointerRenderChanges()
    const previousPreview = this.editorInput?.sceneryPreview() ?? null
    this.editorInput?.cancelActiveGesture()
    this.renderChanges(changes)
    this.previewRenderPending ||= usesGroundBrush(this.currentSnapshot?.editorUi.tool)
    this.refreshTreePreview(previousPreview)
  }

  private readonly onWheel = (
    _pointer: Phaser.Input.Pointer,
    _objects: readonly Phaser.GameObjects.GameObject[],
    _deltaX: number,
    deltaY: number,
  ): void => {
    if (this.controller.snapshot().mode !== 'editor') return
    const multiplier = deltaY < 0 ? 1.12 : 1 / 1.12
    this.editorInput?.zoomBy(
      this.editorCamera.zoom * multiplier - this.editorCamera.zoom,
    )
  }

  private renderSnapshot(snapshot: AppSnapshot): void {
    const previousRenderState = this.currentRenderState
    const oldSnapshot = this.currentSnapshot
    const previousPreview = this.editorInput?.sceneryPreview() ?? null
    this.currentSnapshot = snapshot
    // Coalesce slider input to one scenery render per Phaser frame; do not
    // invalidate the committed geometry or camera.
    this.updateSceneryRotationPreview(oldSnapshot, snapshot)
    if (isSceneryRotationPreviewOnly(oldSnapshot, snapshot)) return
    this.requestSceneryReveal(oldSnapshot, snapshot)
    const gestureContextChanged = oldSnapshot && gestureChanged(oldSnapshot, snapshot)
    if (gestureContextChanged) {
      this.editorInput?.cancelActiveGesture()
      this.previewRenderPending = true
    }
    const cameraChanged = this.updateCameraForSnapshot(snapshot, previousRenderState)
    this.renderSnapshotChanges(snapshot, previousRenderState, cameraChanged, { gestureContextChanged, previousPreview, oldSnapshot })
    this.updateSplitSelection(snapshot, oldSnapshot)
  }

  private requestSceneryReveal(before: AppSnapshot | undefined, next: AppSnapshot) {
    this.revealSceneryPending ||= Boolean(next.editorUi.selectedScenery) &&
      (before?.editorUi.selectedScenery !== next.editorUi.selectedScenery || before?.editor !== next.editor)
  }

  private updateSplitSelection(snapshot: AppSnapshot, previous?: AppSnapshot): void {
    const input = this.editorInput
    const request = snapshot.editorUi.splitRequest
    if (!input || !previous) return
    if (request && request !== previous.editorUi.splitRequest) {
      if (request.action === 'remove') input.removeSplit()
      else input.cancelSplit()
    } else if (previous.editorUi.tool === 'split' && (snapshot.editorUi.tool !== 'split' ||
      this.changedCourse(previous, snapshot))) {
      input.cancelSplit()
    } else if (snapshot.editorUi.tool !== 'split' || snapshot.editor.splits === previous.editor.splits) return
    this.overlayRenderPending = true
    syncSplitStatus(input, this.controller)
  }

  private changedCourse(previous: AppSnapshot, snapshot: AppSnapshot) {
    return previous.currentTrack?.id !== snapshot.currentTrack?.id
  }

  private updateSceneryRotationPreview(oldSnapshot: AppSnapshot | undefined, snapshot: AppSnapshot): void {
    if (oldSnapshot?.sceneryRotationPreview !== snapshot.sceneryRotationPreview) {
      this.sceneryRotationRenderPending ||= oldSnapshot?.sceneryRotationPreview?.target.type === 'tree' ||
        snapshot.sceneryRotationPreview?.target.type === 'tree'
    }
  }

  private updateCameraForSnapshot(snapshot: AppSnapshot, previousRenderState: EditorRenderState | undefined): boolean {
    const trackId = snapshot.currentTrack?.id
    const trackChanged = trackId !== this.cameraTrackId
    const request = snapshot.editorUi.cameraRequest
    const requestedAction = request && request.sequence !== this.lastCameraRequest ? request.action : undefined
    const cameraAction = trackChanged ? this.initialFrame(snapshot) : requestedAction
    this.cameraTrackId = trackId
    this.lastCameraRequest = request?.sequence ?? -1
    if (cameraAction) {
      this.frameCourse(cameraAction, snapshot)
    }
    const cameraChanged = cameraAction !== undefined
    // Phaser creates a new camera each time the scene starts.
    if (cameraChanged || (!previousRenderState && !this.driftLayer)) this.applyCamera()
    return cameraChanged
  }

  private initialFrame(snapshot: AppSnapshot): Parameters<typeof applyEditorCameraAction>[1] {
    if (snapshot.driftEditor || snapshot.editor.objectives || !snapshot.editor.points.length) return 'fit'
    const position = editorIssues(snapshot, this.trackGeometry().path)[0]?.position
    return position ? { issueIndex: 0, position } : 'fit'
  }

  private frameCourse(cameraAction: Parameters<typeof applyEditorCameraAction>[1], snapshot: AppSnapshot): void {
    Object.assign(
      this.editorCamera,
      applyEditorCameraAction(
        this.editorCamera,
        cameraAction,
        cameraAction === 'zoom-in' ? [] : this.framingPoints(snapshot),
        cameraAction === 'zoom-in' ? this.viewport() : this.fitViewport(),
      ),
    )
  }

  private framingPoints(snapshot: AppSnapshot) {
    if (this.driftLayer) return this.driftLayer.framingPoints(snapshot)
    const road = this.trackGeometry().path
    const points = road.splits ? road.points.concat(...road.splits.map(arm => arm.path.points)) : road.points
    return arcadeFramingPoints(snapshot.editor, points)
  }

  private renderSnapshotChanges(
    snapshot: AppSnapshot,
    previousRenderState: EditorRenderState | undefined,
    cameraChanged: boolean,
    { gestureContextChanged, previousPreview, oldSnapshot }: {
      gestureContextChanged: boolean | undefined
      previousPreview: ReturnType<EditorInputController['sceneryPreview']>
      oldSnapshot: AppSnapshot | undefined
    },
  ): void {
    const renderState = this.editorRenderState(snapshot)
    this.currentRenderState = renderState
    const changes = editorSnapshotRenderChanges(
      previousRenderState,
      renderState,
      cameraChanged,
    )
    this.overlayRenderPending ||= arcadeEditorChanged(oldSnapshot, snapshot)
    this.renderChanges(changes)
    // A drawing gesture can end without changing the final points reference.
    // Restore committed material layers even in that case.
    if (oldSnapshot?.editor.gestureStart && !snapshot.editor.gestureStart) {
      this.worldRenderPending = true
    }
    if (editorTreeRenderRequired(previousRenderState, renderState) ||
      (gestureContextChanged && treePreviewRenderRequired(previousPreview, this.editorInput?.sceneryPreview() ?? null))) {
      this.renderSceneryPresentation(true)
    }
    if (cameraChanged && !changes.world) this.refreshTerrainForCamera()
  }

  private renderChanges(changes: EditorRenderChanges): void {
    const snapshot = this.currentSnapshot
    if (!snapshot) return
    const night = snapshot.currentTrack?.lighting === 'night'
    this.cameras.main.setBackgroundColor(
      (night ? getTrackEnvironment(snapshot.editor.environmentId).night : getTrackEnvironment(snapshot.editor.environmentId).day).editorGround,
    )
    this.renderGroundPresentation()
    // A touch release can append, simplify and close a stroke in one frame.
    this.worldRenderPending ||= changes.world
    this.overlayRenderPending ||= changes.overlay
    if (changes.appearance || changes.world) {
      this.zones.invalidate()
      this.renderSceneryPresentation()
    }
    if (changes.grid) this.renderGridPresentation()
    if (changes.preview) this.previewRenderPending = true
  }

  private renderPendingGeometry(): void {
    if (!this.worldRenderPending && !this.overlayRenderPending) return
    if (this.driftLayer) {
      if (this.overlayRenderPending && this.currentSnapshot) {
        this.overlayGraphics?.clear()
        this.renderSelectedScenery(this.currentSnapshot)
        this.lastOverlayZoom = this.editorCamera.zoom
      }
      this.worldRenderPending = false
      this.overlayRenderPending = false
      return
    }
    const geometry = this.trackGeometry()
    if (this.worldRenderPending) {
      this.worldRenderPending = false
      this.renderWorldPresentation(geometry)
    }
    if (this.overlayRenderPending) {
      this.overlayRenderPending = false
      this.renderOverlayPresentation(geometry)
    }
  }

  private renderWorldPresentation(geometry: TrackGeometry): void {
    if (!this.currentSnapshot || !this.trackGraphics || !this.roadMarkingGraphics ||
        !this.terrainGraphics || !this.sceneryGraphics) return
    const snapshot = this.currentSnapshot
    const night = snapshot.currentTrack?.lighting === 'night'
    this.rasterizeWorld = needsRoadRaster(geometry)
    this.trackGraphics.clear()
    this.roadMarkingGraphics.clear()
    // Terrain and bitmap lifetime stay separate from scene camera and input policy.
    this.terrainPresentation?.renderWorld(geometry, snapshot, this.currentRenderState ?? this.editorRenderState(snapshot), this.editorCamera.zoom)
    renderTrackGeometryBase(
      this.trackGraphics,
      geometry,
      night,
      snapshot.editor.environmentId,
      { markings: this.roadMarkingGraphics, points: snapshot.editor.points },
    )
    renderTrackStartGridPreview(this.roadMarkingGraphics, geometry)
    this.renderRoadStructures(geometry, night, snapshot.editor.environmentId)
    this.roadRaster?.invalidate()
    this.bitmapRoadRaster?.invalidate()
    this.bitmapMarkingRaster?.invalidate()
  }

  private renderRoadStructures(geometry: TrackGeometry, night: boolean, environment: AppSnapshot['editor']['environmentId']): void {
    if (!this.structureUnderlayGraphics || !this.structureDeckGraphics || !this.structureWallGraphics || !this.lampGraphics) return
    this.structureUnderlayGraphics.clear()
    this.structureDeckGraphics.clear()
    this.structureWallGraphics.clear()
    this.lampGraphics.clear()
    const style = { shadowMode: 'local-ground' as const, environment }
    renderBridgeUnderlay(this.structureUnderlayGraphics, geometry, night, style)
    renderBridgeDeck(this.structureDeckGraphics, geometry, night, { ...style, rampApproachGraphics: this.structureUnderlayGraphics })
    renderBridgeSideWalls(this.structureWallGraphics, geometry, night, style)
    renderLampPosts(
      this.lampGraphics,
      buildLampPosts(geometry, 'local-ground'),
      night,
    )
  }

  private refreshTreePreview(previous: ReturnType<EditorInputController['sceneryPreview']>): void {
    const current = this.editorInput?.sceneryPreview() ?? null
    if (!treePreviewRenderRequired(previous, current)) return
    if (current?.type === 'tree' && this.sceneryGraphics && this.treePreviewGraphics) {
      if (this.renderedTreePreviewIndex !== current.index) {
        const snapshot = this.currentSnapshot
        if (!snapshot) return
        const rotation = snapshot.sceneryRotationPreview
        const trees = rotation?.target.type === 'tree'
          ? snapshot.editor.trees.map((tree, index) => index === rotation.target.index ? { ...tree, rotation: rotation.rotation } : tree)
          : snapshot.editor.trees
        this.renderTreeLayers(trees.filter((_, index) => index !== current.index))
        this.renderedTreePreviewIndex = current.index
      }
      this.renderTreeDragPreview(current.index, current.position)
      return
    }
    if (this.renderedTreePreviewIndex === undefined) return
    this.renderedTreePreviewIndex = undefined
    this.clearTreePreviewLayers()
    this.renderSceneryPresentation(true)
  }

  private clearTreePreviewLayers(): void {
    this.treePreviewGraphics?.clear()
    if (this.treePreviewGraphics) destroyTreeSprites(this.treePreviewGraphics)
    this.treePreviewCanopyGraphics?.clear()
    if (this.treePreviewCanopyGraphics) destroyTreeSprites(this.treePreviewCanopyGraphics)
  }

  private renderTreeLayers(trees: readonly Tree[]): void {
    const snapshot = this.currentSnapshot
    if (!snapshot || !this.sceneryGraphics) return
    renderTrees(this.sceneryGraphics, trees, snapshot.currentTrack?.lighting === 'night', { terrainSurface: this.trackGeometry().path.terrainSurface, environment: snapshot.editor.environmentId, viewBounds: undefined, staticGpuBatch: false, canopyGraphics: this.treeCanopyGraphics })
  }

  private renderTreeDragPreview(index: number, position: { readonly x: number; readonly y: number }): void {
    const snapshot = this.currentSnapshot
    const tree = snapshot?.editor.trees[index]
    if (!snapshot || !tree || !this.treePreviewGraphics) return
    const rotation = snapshot.sceneryRotationPreview?.target.type === 'tree' && snapshot.sceneryRotationPreview.target.index === index
      ? snapshot.sceneryRotationPreview.rotation
      : tree.rotation
    renderTrees(this.treePreviewGraphics, [{ ...tree, ...position, ...(rotation === undefined ? {} : { rotation }) }], snapshot.currentTrack?.lighting === 'night', { terrainSurface: this.trackGeometry().path.terrainSurface, environment: snapshot.editor.environmentId, viewBounds: undefined, staticGpuBatch: false, canopyGraphics: this.treePreviewCanopyGraphics, artworkFor: () => raceTreeSpriteKind(tree) })
  }

  private resolvePropPreview(snapshot: AppSnapshot, preview: ReturnType<EditorInputController['sceneryPreview']>) {
    const rotation = snapshot.sceneryRotationPreview
    if (rotation?.target.type === 'prop') {
      const prop = snapshot.editor.scenery[rotation.target.index]
      if (prop) return { index: rotation.target.index, position: prop, rotation: rotation.rotation }
    }
    return preview?.type === 'prop' ? preview : undefined
  }

  private renderSceneryPresentation(renderTreesLayer = false): void {
    const snapshot = this.currentSnapshot
    if (!snapshot) return
    const camera = this.cameras.main
    const preview = this.editorInput?.sceneryPreview() ?? null
    const propPreview = this.resolvePropPreview(snapshot, preview)
    this.environmentSceneryRenderer?.render({ centerX: this.editorCamera.x, centerY: this.editorCamera.y, width: camera.width / this.pixelRatio(), height: camera.height / this.pixelRatio(), zoom: this.editorCamera.zoom, rotation: 0 }, snapshot.editor.environmentId, snapshot.editor.scenery, snapshot.currentTrack?.lighting === 'night', propPreview)
    if (renderTreesLayer && this.sceneryGraphics) this.refreshStaticTrees(snapshot, preview)
  }

  private refreshStaticTrees(snapshot: AppSnapshot, preview: ReturnType<EditorInputController['sceneryPreview']>): void {
    const rotation = snapshot.sceneryRotationPreview
    this.sceneryRotationRenderPending = false
    const trees = rotation?.target.type === 'tree'
      ? snapshot.editor.trees.map((tree, index) => index === rotation.target.index ? { ...tree, rotation: rotation.rotation } : tree)
      : snapshot.editor.trees
    const activePreview = preview?.type === 'tree' ? preview : null
    const staticTrees = activePreview ? trees.filter((_, index) => index !== activePreview.index) : trees
    this.renderTreeLayers(staticTrees)
    this.renderedTreePreviewIndex = activePreview?.index
    if (!activePreview) {
      this.clearTreePreviewLayers()
      return
    }
    this.treePreviewGraphics?.clear()
    this.treePreviewCanopyGraphics?.clear()
    this.renderTreeDragPreview(activePreview.index, activePreview.position)
  }

  /** Zooming only rebuilds terrain when crossing a detail threshold.
   * Road, bridges, and authored geometry stay exactly as they were. */
  private refreshTerrainForCamera(): void {
    if (this.driftLayer || !this.terrainGraphics || !this.currentSnapshot || !this.currentRenderState || this.worldRenderPending || this.currentRenderState.roadDrag) return
    this.terrainPresentation?.refreshForCamera(this.trackGeometry(), this.currentSnapshot, this.currentRenderState, this.editorCamera.zoom)
  }

  private renderGroundPresentation(): void {
    if (!this.currentSnapshot) return
    const camera = this.cameras.main
    if (this.driftLayer) this.groundRenderer?.setEditorGroundReplacement(
      this.currentSnapshot.editor.environmentId === 'cityscape' ? driftParkingTile() : undefined)
    this.groundRenderer?.render(
      {
        centerX: this.editorCamera.x,
        centerY: this.editorCamera.y,
        width: camera.width / this.pixelRatio(),
        height: camera.height / this.pixelRatio(),
        zoom: this.editorCamera.zoom,
        rotation: 0,
      },
      this.currentSnapshot.currentTrack?.lighting === 'night',
      this.currentSnapshot.editor.environmentId,
      this.currentSnapshot.preferences?.graphicsQuality === 'low',
      this.editorInput?.texturePaintPreview() ?? activeTexturePaint(this.currentSnapshot.editor),
    )
  }

  private renderGridPresentation(): void {
    if (!this.gridGraphics || !this.currentSnapshot) return
    const snapshot = this.currentSnapshot
    const night = snapshot.currentTrack?.lighting === 'night'
    this.gridGraphics.clear()
    if (snapshot.editorUi.grid) {
      const halfWidth = this.viewport().width / (2 * this.editorCamera.zoom)
      const halfHeight =
        this.viewport().height / (2 * this.editorCamera.zoom)
      renderEditorGrid(
        this.gridGraphics,
        {
          left: this.editorCamera.x - halfWidth,
          top: this.editorCamera.y - halfHeight,
          right: this.editorCamera.x + halfWidth,
          bottom: this.editorCamera.y + halfHeight,
        },
        night,
        this.editorCamera.zoom,
      )
    }
  }

  private renderBrushPreview(view: GroundViewport): void {
    const graphics = this.terrainPreviewGraphics
    if (!graphics) return
    graphics.clear()
    if (usesGroundBrush(this.currentSnapshot?.editorUi.tool)) {
      const snapshot = this.currentSnapshot
      if (snapshot?.editorUi.tool === 'zone') {
        const saved = activeSceneryZones(snapshot.editor)
        const selected = snapshot.editorUi.selectedZone
        renderZoneMask(graphics, this.editorInput?.sceneryZonesPreview() ?? saved, groundViewportBounds(view),
          zoneMaskSelection(saved, selected))
      }
      renderTextureBrushCursor(graphics, this.editorInput?.texture.cursor(), this.editorCamera.zoom)
    } else if (!this.driftLayer) {
      this.renderTerrainPreviewPresentation(graphics)
    }
  }

  private renderTerrainPreviewPresentation(graphics: Phaser.GameObjects.Graphics): void {
    const { currentSnapshot: snapshot, editorInput: input } = this
    if (!snapshot || !input) return
    const night = snapshot.currentTrack?.lighting === 'night'
    const environment = getTrackEnvironment(snapshot.editor.environmentId)
    const palette = night ? environment.night : environment.day
    const overview = terrainDetailForView(snapshot.editor.terrain.cells.length, this.editorCamera.zoom) === 'overview'
    const preview = overview ? null : input.terrainImpactPreview()
    if (!preview) {
      this.compiledTerrainPreviewRevision = undefined
      this.terrainPreviewImpacts = []
    } else if (terrainPreviewCompileRequired(this.compiledTerrainPreviewRevision, preview)) {
      this.compileTerrainPreview(snapshot, preview)
    }
    for (const impact of this.terrainPreviewImpacts) {
      renderTerrainImpactPreview(graphics, impact.surface, impact.roadSegments, {
        night, bounds: impact.bounds, palette,
      })
    }
    renderTerrainPreview(graphics, input.terrainCellPreview(), night, palette)
  }

  private compileTerrainPreview(snapshot: AppSnapshot, preview: TerrainImpactPreview): void {
    this.compiledTerrainPreviewRevision = preview.revision
    const regions = buildTerrainPreviewRegions(preview)
    this.terrainPreviewImpacts = []
    if (regions.length === 0) return
    const committed = this.trackGeometry().path
    const candidateCells = collectTerrainPreviewCells(regions)
    const candidate = this.geometry.get({
      routeKind: snapshot.editor.routeKind,
      points: snapshot.editor.points,
      terrain: { cellSize: preview.baseTerrain.cellSize, cells: [...candidateCells.values()] },
      ...(snapshot.editor.start ? { start: snapshot.editor.start } : {}),
    }).path
    this.terrainPreviewImpacts = regions.map((region): TerrainPreviewImpact => ({
      surface: candidate.terrainSurface,
      bounds: region.bounds,
      roadSegments: buildTerrainPreviewRoadSegments(committed, candidate, region.bounds),
    }))
  }

  private renderRoadDragPreview(): void {
    const graphics = this.roadPreviewGraphics
    const editor = this.currentSnapshot?.editor
    if (!graphics || !editor) return
    const preview = this.editorInput?.roadPointPreview()
    const { zoom } = this.editorCamera
    if (preview === this.lastRoadPreview && (!preview || zoom === this.lastRoadPreviewZoom)) return
    this.lastRoadPreview = preview
    this.lastRoadPreviewZoom = zoom
    graphics.clear()
    if (preview) {
      const spans = previewRoadPointMove(editor.points, editor.routeKind, preview.index, preview.position)
      renderRoadPointPreview(graphics, spans, preview.position, zoom)
    }
  }

  private renderOverlayPresentation(geometry: TrackGeometry): void {
    if (!this.overlayGraphics || !this.currentSnapshot) return
    const snapshot = this.currentSnapshot
    this.overlayGraphics.clear()
    if (snapshot.editorUi.tool !== 'split') renderEditorOverlay(
      this.overlayGraphics,
      snapshot.editor,
      geometry,
      { tool: snapshot.editorUi.tool, selectedPoint: snapshot.editorUi.selectedPoint ?? undefined,
      selectedCrossing: snapshot.editorUi.selectedCrossing,
      zoom: this.editorCamera.zoom },
    )
    if (snapshot.editorUi.tool === 'split' && this.editorInput) {
      renderSplitPreview(this.overlayGraphics, this.editorInput, this.editorCamera.zoom, geometry.start.reversed)
    }
    if (snapshot.editorUi.tool === 'select' && this.editorInput) {
      renderJunctions(this.overlayGraphics, this.editorInput, 1 / this.editorCamera.zoom, geometry.start.reversed)
      const preview = this.editorInput.splitPreview()
      if (preview) renderSplitDrag(this.overlayGraphics, preview, this.editorCamera.zoom)
    }
    if (!openStrokeHint(snapshot.editor, geometry.path)) {
      renderEditorIssues(this.overlayGraphics, geometry.path, editorIssues(snapshot, geometry.path), this.editorCamera.zoom)
    }
    if (snapshot.editor.objectives) drawArcadeEditor(this.overlayGraphics, snapshot, geometry, this.editorCamera.zoom)
    this.renderSelectedScenery(snapshot)
    this.lastOverlayZoom = this.editorCamera.zoom
    renderRecoveryCheckpoints(this.overlayGraphics, geometry.path,
      resolveRecoveryCheckpoints(geometry.path, snapshot.editor.recoveryCheckpoints), this.editorCamera.zoom)
  }

  private scenerySelection(snapshot: AppSnapshot) {
    const selected = snapshot.editorUi.selectedScenery
    if (snapshot.editorUi.tool !== 'tree' || !selected) return undefined
    const item = selected.type === 'tree' ? snapshot.editor.trees[selected.index] : snapshot.editor.scenery[selected.index]
    if (!item) return undefined
    const radius = 'kind' in item ? getTrackEnvironment(snapshot.editor.environmentId).scenery[item.kind]?.radius ?? 0 : TREE_SIZE / 2
    return { item, radius: radius * sceneryScale(item) }
  }

  private revealScenery(): void {
    this.revealSceneryPending = false
    const selected = this.currentSnapshot && this.scenerySelection(this.currentSnapshot)
    if (!selected) return
    const next = revealEditorSelection(this.editorCamera, this.fitViewport(), selected.item, selected.radius)
    if (next === this.editorCamera) return
    Object.assign(this.editorCamera, next)
    this.applyCamera()
    this.refreshTerrainForCamera()
    this.renderGridPresentation()
  }

  private renderSelectedScenery(snapshot: AppSnapshot): void {
    const selected = this.scenerySelection(snapshot)
    if (!this.overlayGraphics || !selected) return
    const { item, radius } = selected
    const zoom = this.editorCamera.zoom
    this.overlayGraphics.lineStyle(2 / zoom, 0x80e5ff, 0.95)
    this.overlayGraphics.strokeCircle(item.x, item.y, radius + 4 / zoom)
  }

  private editorRenderState(snapshot: AppSnapshot): EditorRenderState {
    return {
      routeKind: snapshot.editor.routeKind,
      roadDrag: snapshot.editorUi.tool === 'select' && snapshot.editor.gestureStart !== null &&
        snapshot.editor.points !== snapshot.editor.gestureStart.points,
      points: snapshot.editor.points,
      splits: snapshot.editor.splits,
      terrain: snapshot.editor.terrain,
      trees: snapshot.editor.trees,
      scenery: snapshot.editor.scenery,
      recoveryCheckpoints: snapshot.editor.recoveryCheckpoints,
      environmentId: snapshot.editor.environmentId,
      roadZones: roadsideZones(snapshot.editor.environmentId, activeSceneryZones(snapshot.editor)),
      start: snapshot.editor.start,
      night: snapshot.currentTrack?.lighting === 'night',
      grid: snapshot.editorUi.grid,
      selectedScenery: snapshot.editorUi.selectedScenery,
      selectedPoint: snapshot.editorUi.selectedPoint,
      selectedCrossing: snapshot.editorUi.selectedCrossing,
      tool: snapshot.editorUi.tool,
      terrainMode: snapshot.editorUi.terrainBrush.mode,
      terrainRadius: snapshot.editorUi.terrainBrush.radius,
    }
  }

  private pointerRenderChanges(): EditorRenderChanges {
    return editorPointerRenderChanges(
      this.currentSnapshot?.editorUi.tool ?? 'draw',
    )
  }

  private trackGeometry() {
    const snapshot = this.currentSnapshot ?? this.controller.snapshot()
    return this.geometry.get({
      routeKind: snapshot.editor.routeKind,
      points: snapshot.editor.points,
      splits: snapshot.editor.splits,
      terrain: snapshot.editor.terrain,
      ...(snapshot.editor.start ? { start: snapshot.editor.start } : {}),
    })
  }

  private pointerSample(event: PointerEvent): PointerSample {
    return {
      id: event.pointerId,
      x: this.scale.transformX(event.pageX) / this.pixelRatio(),
      y: this.scale.transformY(event.pageY) / this.pixelRatio(),
    }
  }

  private viewport(): EditorViewport {
    return {
      width: Math.max(1, this.cameras.main.width / this.pixelRatio()),
      height: Math.max(1, this.cameras.main.height / this.pixelRatio()),
    }
  }

  private fitViewport(): EditorViewport {
    return editorFitViewport(this.viewport(), this.game.canvas)
  }

  private onEditorResize(): void {
    this.revealSceneryPending = Boolean(this.currentSnapshot?.editorUi.selectedScenery)
    // Phaser resizes the viewport around its old origin. Re-center it on
    // the same road section used by editorScreenToWorld after rotation.
    this.applyCamera()
    this.renderGridPresentation()
  }

  private applyCamera(): void {
    this.cameras.main.setZoom(this.editorCamera.zoom * this.pixelRatio())
    this.cameras.main.centerOn(this.editorCamera.x, this.editorCamera.y)
    this.previewRenderPending ||= usesGroundBrush(this.currentSnapshot?.editorUi.tool)
  }

  private readonly invalidateRasters = (): void => {
    this.driftLayer?.invalidate()
    this.zones.destroy()
    this.terrainPresentation?.invalidateRaster()
    this.roadRaster?.invalidate()
    this.bitmapRoadRaster?.invalidate()
    this.bitmapMarkingRaster?.invalidate()
  }

  private readonly suspendZonePresentation = (): void => {
    this.editorInput?.cancelActiveGesture()
    this.previewRenderPending = true
    this.zones.destroy()
  }

  private releaseTrees() {
    if (this.sceneryGraphics) destroyTreeSprites(this.sceneryGraphics)
    if (this.treeCanopyGraphics) destroyTreeSprites(this.treeCanopyGraphics)
    if (this.treePreviewGraphics) destroyTreeSprites(this.treePreviewGraphics)
    if (this.treePreviewCanopyGraphics) destroyTreeSprites(this.treePreviewCanopyGraphics)
    this.renderedTreePreviewIndex = undefined
  }

  private dispose(): void {
    this.driftLayer?.destroy()
    this.driftLayer = undefined
    this.pointerListeners?.abort()
    this.pointerListeners = undefined
    this.editorInput?.cancelActiveGesture()
    this.releaseTrees()
    this.unsubscribe?.()
    this.unsubscribe = undefined
    this.input.off('wheel', this.onWheel, this)
    this.scale.off(Phaser.Scale.Events.RESIZE, this.onEditorResize, this)
    this.game.renderer?.off(Phaser.Renderer.Events.RESTORE_WEBGL, this.invalidateRasters)
    this.events.off(Phaser.Scenes.Events.SLEEP, this.suspendZonePresentation)
    this.zones.destroy()
    this.groundRenderer?.destroy()
    this.groundRenderer = undefined
    this.environmentSceneryRenderer?.destroy()
    this.environmentSceneryRenderer = undefined
    this.editorInput = undefined
    this.sceneryRotationRenderPending = false
    this.currentSnapshot = undefined
    this.currentRenderState = undefined
    this.worldRenderPending = false
    this.overlayRenderPending = false
    this.lastRoadPreview = undefined
    this.previewRenderPending = false
    this.compiledTerrainPreviewRevision = undefined
    this.terrainPreviewImpacts = []
    this.roadRaster = undefined
    this.bitmapRoadRaster = undefined
    this.adaptiveRoadVisible = false
    this.bitmapMarkingRaster = undefined
    this.terrainPresentation?.destroy()
    this.terrainPresentation = undefined
    this.rasterizeWorld = false
  }
}
