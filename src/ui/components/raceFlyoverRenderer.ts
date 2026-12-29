import { overviewPromenade } from '@/presentation/environments/desert/promenade'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { groundFrame } from '@/presentation/environments/daylightArt'
import type { ShopAppearance } from '@/domain/progression/shopAppearance'
import type { PaintChoice, PaintColor } from '@/domain/progression/carPaint'
import { VINTAGE_SKIN_ID, matchesVehicleSkin, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { TREE_SIZE, sceneryScale, sceneryRotation } from '@/domain/track/sceneryTransform'
import { ROAD_GEOMETRY } from '@/domain/config'
import { kidsRoomRoadDash, roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { citySidewalks } from '@/presentation/environments/citySidewalk'
import { DOWNTOWN_WALK_WIDTH } from '@/presentation/environments/streetFrontages'
import { shoulderLandClip } from '@/presentation/environments/roadShoulder'
import { districtRoadColor, districtRoadStyles } from '@/presentation/environments/districtRoad'
import { circuitEdgePaintColor, circuitEdgePaintMouths, circuitEdgeStrips, isGroundLevelAsphalt, usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import { junctionMarkingMask } from '@/presentation/crossingPresentation'
import { roadBlendCss, type RoadBlendColorKey } from '@/presentation/environments/roadBlendColor'
import { roadSurfaceBlends, type RoadSurfaceBlend } from '@/presentation/environments/roadSurfaceBlend'
import { shorelineBands } from '@/presentation/environments/shorelineMaterials'
import { buildBridgePresentation } from '@/phaser/rendering/bridgeRenderer'
import { boundsVisible } from '@/phaser/rendering/roadRibbonRenderer'
import { bridgePaintCommands, paintBridgeCanvas } from '@/presentation/environments/bridgeMaterials'
import { buildRoadDecorations, roadDecorationReplacesStripe, type DecorationMark } from '@/presentation/roadDecorations'
import { getMeadowBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { createKidsRoomFlyoverRoadTiles } from '@/presentation/environments/meadowBitmapTiles'
import { getNightHeadlightBeam, NIGHT_HEADLIGHT } from '@/presentation/nightLighting'
import { getVehicleBodyBitmap, vehicleSkinBounds } from '@/presentation/vehicleBitmapArt'
import { paintVehicleNeon, VEHICLE_NEON_TEXTURE_SIZE, vehicleNeonAlpha, vehicleNeonSize } from '@/presentation/vehicleNeon'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { drawVehicleArtworkOnCanvas, VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import type { CarId, LightingMode, Track, Vector2 } from '@/domain/model'
import type { RoadPath, RoadPathPoint } from '@/domain/track/pathBuilder'
import { buildRoadRibbon, type RoadRibbonSample, type TrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import { getSceneryAtlas, getSceneryBitmap, raceTreeSpriteKind, sceneryAtlasCell, SCENERY_SPRITE_SIZE, type SceneryBitmapResolver } from '@/presentation/environments/sceneryBitmapArt'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import { createFlyoverZones } from '@/presentation/environments/zonePresentation'
import { createCanvasGroundPaint } from '@/presentation/environments/groundPaintLayer'
import {
  GROUND_TILE_SIZE,
  groundViewportBounds,
  visibleGroundTilesForViewport,
  type GroundViewport,
} from '@/presentation/environments/groundTexture'

interface RoutePosition extends Vector2 {
  readonly angle: number
}

function traceClosedPolygon(ctx: CanvasRenderingContext2D, points: readonly Vector2[]): void {
  for (const [index, point] of points.entries()) {
    if (index === 0) ctx.moveTo(point.x, point.y)
    else ctx.lineTo(point.x, point.y)
  }
  ctx.closePath()
}

function drawGroundTexture(ctx: CanvasRenderingContext2D, viewport: GroundViewport, night: boolean, environmentId: TrackEnvironmentId): void {
  // Use the shared base-resolution ground tile cache, never HD ground.
  for (const tile of visibleGroundTilesForViewport(viewport)) {
    ctx.drawImage(
      getEnvironmentTileImage(environmentId, groundFrame(tile, night), night),
      tile.x * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
      tile.y * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
    )
  }
}

function buildHillRuns(track: Track) {
  // Merge adjacent authored terrain cells into short rows to preserve large shapes
  // without painting tens of thousands of individual tiles per animation frame.
  const hills = track.terrain.cells.filter(cell => cell.kind === 'hill')
    .sort((a, b) => a.row - b.row || a.column - b.column)
  const runs: { level: number; row: number; column: number; count: number }[] = []
  for (const { column, row, level = 1 } of hills) {
    const last = runs.at(-1)
    if (last && last.level === level && last.row === row && last.column + last.count === column) last.count++
    else runs.push({ level, row, column, count: 1 })
  }
  return runs
}

export interface FlyoverAppearance {
  vintage?: boolean | undefined
  skin?: VehicleSkinId | undefined
  paint?: PaintChoice | undefined
  neonColor?: PaintColor | undefined
  finish?: ShopAppearance['finish'] | undefined
}

interface FlyoverFrame extends FlyoverAppearance {
  elapsedSeconds: number
  car: CarId
  ghost: boolean
}

/** Prepared terrain, road and scenery do not depend on the selected car. */
export function createRaceFlyoverRenderer(geometry: TrackGeometry, track: Track, lighting: LightingMode) {
  const path = geometry.path
  const direction = geometry.start.reversed ? -1 : 1
  const night = lighting === 'night'
  const environmentId = normalizeTrackEnvironmentId(track.environmentId)
  const palette = getTrackEnvironment(environmentId)[lighting]
  const { pointAt, position } = createFlyoverRoute(geometry)
  const drawCar = createFlyoverCarPainter(night)
  const drawPaint = createCanvasGroundPaint(activeTexturePaint(track), night, environmentId)
  const routeLength = Math.abs((geometry.finish?.distance ?? geometry.start.distance) - geometry.start.distance)
  const drawZones = createFlyoverZones(track, geometry, night)
  const drawTerrain = createFlyoverTerrainPainter(path, track, lighting, environmentId)
  const drawRoad = createFlyoverRoadPainter(geometry, track, environmentId, night)
  const drawScenery = createFlyoverSceneryPainter(track, environmentId, lighting)
  const drawLandmarks = createFlyoverLandmarkPainter(geometry, environmentId, night, pointAt)
  function drawFrame(ctx: CanvasRenderingContext2D, width: number, height: number, frame: FlyoverFrame): void {
    const { elapsedSeconds, car, ghost } = frame
    if (width <= 0 || height <= 0) return
    const travel = 45 + Math.max(0, elapsedSeconds) * 70
    const distance = geometry.start.distance + direction * (!path.closed && routeLength > 0 ? travel % routeLength : travel)
    const player = position(distance)
    const ahead = position(distance + direction * 75)
    const cameraAngle = Math.atan2(ahead.y - player.y, ahead.x - player.x)
    const heading = Number.isFinite(cameraAngle) ? cameraAngle : player.angle
    const drift = Math.sin(elapsedSeconds * 0.45)
    const altitude = Math.cos(elapsedSeconds * 0.36)
    const baseScale = Math.max(0.23, Math.min(0.44, height / 440))
    const scale = baseScale * (1 + altitude * 0.035)
    const rotation = -heading - Math.PI / 2 + drift * 0.05
    const focusX = width * (0.5 + drift * 0.03)
    const focusY = height * (0.66 + altitude * 0.02)
    const radius = Math.hypot(width, height) / scale + 200
    const visible = (x: number, y: number) => Math.abs(x - player.x) < radius && Math.abs(y - player.y) < radius

    ctx.clearRect(0, 0, width, height)
    ctx.fillStyle = palette.flyoverGround
    ctx.fillRect(0, 0, width, height)
    ctx.save()
    ctx.translate(focusX, focusY)
    // The camera follows the road with a slight drifting yaw, like a hovering drone.
    ctx.rotate(rotation)
    ctx.scale(scale, scale)
    ctx.translate(-player.x, -player.y)
    // Map the viewport center back to world space because the car sits below it.
    const offsetX = (width / 2 - focusX) / scale
    const offsetY = (height / 2 - focusY) / scale
    const worldView: GroundViewport = {
      centerX: player.x + Math.cos(rotation) * offsetX + Math.sin(rotation) * offsetY,
      centerY: player.y - Math.sin(rotation) * offsetX + Math.cos(rotation) * offsetY,
      width,
      height,
      zoom: scale,
      rotation,
      minimumZoom: baseScale * (1 - 0.035),
    }
    drawGroundTexture(ctx, worldView, night, environmentId)
    drawPaint?.(ctx, worldView)

    drawTerrain(ctx, player, radius)
    drawZones?.(ctx, worldView)
    drawRoad(ctx, visible, worldView)
    drawScenery(ctx, player, radius, visible, rotation)
    drawLandmarks(ctx, visible)
    if (!ghost) {
      drawCar(ctx, position(distance + direction * 100), car === 'red' ? 'yellow' : 'red', -14)
      drawCar(ctx, position(distance - direction * 95), car === 'green' ? 'blue' : 'green', 14)
    }
    drawCar(ctx, player, car, 0, frame)
    ctx.restore()
  }
  return drawFrame
}

function createFlyoverRoute(geometry: TrackGeometry) {
  const path = geometry.path
  const points = path.points
  const reverse = geometry.start.reversed
  function pointAt(distance: number): Vector2 {
    const first = points[0]
    if (!first) return { x: 0, y: 0 }
    const length = path.totalLength
    const target = length > 0
      ? path.closed ? ((distance % length) + length) % length : Math.max(0, Math.min(length, distance))
      : 0
    let low = 0
    let high = points.length - 1
    while (low < high) {
      const middle = Math.floor((low + high) / 2)
      if ((points[middle]?.distance ?? 0) < target) low = middle + 1
      else high = middle
    }
    const last = points[points.length - 1] ?? first
    const closing = path.closed && target > last.distance
    const next = closing ? first : points[low] ?? first
    const previous = closing ? last : points[Math.max(0, low - 1)] ?? next
    const endDistance = closing ? length : next.distance
    const span = endDistance - previous.distance
    const fraction = span > 0 ? (target - previous.distance) / span : 0
    return { x: previous.x + (next.x - previous.x) * fraction, y: previous.y + (next.y - previous.y) * fraction }
  }

  function position(distance: number): RoutePosition {
    const current = pointAt(distance)
    const before = pointAt(distance - 8)
    const after = pointAt(distance + 8)
    const angle = Math.atan2(after.y - before.y, after.x - before.x) + (reverse ? Math.PI : 0)
    return { ...current, angle }
  }

  return { pointAt, position }
}

function createFlyoverCarPainter(night: boolean) {
  let cachedKey = ''
  let cachedSource: HTMLImageElement | undefined
  let bitmap: HTMLCanvasElement | undefined
  let glowColor: PaintColor | undefined
  let glow: HTMLCanvasElement | undefined

  function drawCar(ctx: CanvasRenderingContext2D, position: RoutePosition, carId: CarId, lane: number, appearance?: FlyoverAppearance): void {
    ctx.save()
    ctx.translate(position.x - Math.sin(position.angle) * lane, position.y + Math.cos(position.angle) * lane)
    ctx.rotate(position.angle)
    ctx.scale(VEHICLE_VISUAL_SCALE, VEHICLE_VISUAL_SCALE)
    if (night) {
      ctx.drawImage(getNightHeadlightBeam(), NIGHT_HEADLIGHT.carFrontX - NIGHT_HEADLIGHT.sourceX, -NIGHT_HEADLIGHT.height / 2)
    }
    if (appearance) drawPlayer(ctx, carId, appearance)
    else drawVehicleArtworkOnCanvas(ctx, carId)
    ctx.restore()
  }

  function drawPlayer(ctx: CanvasRenderingContext2D, car: CarId, { vintage, skin = vintage ? VINTAGE_SKIN_ID : undefined, paint = 'factory', neonColor, finish = 'matte' }: FlyoverAppearance): void {
    const validSkin = matchesVehicleSkin(skin, car) ? skin : undefined
    const key = `${car}:${validSkin ?? ''}:${paint}:${finish}`
    const image = getVehicleBodyBitmap(car, validSkin)
    if (key !== cachedKey || cachedSource !== image) {
      cachedKey = key
      cachedSource = image
      bitmap = image && (paint !== 'factory' || finish !== 'matte')
        ? createPaintedVehicleBitmap(image, { car, paint, skin: validSkin, finish }, { night }) : undefined
    }
    const bounds = vehicleSkinBounds(car, validSkin)
    const color = neonColor
    if (color !== glowColor) {
      glowColor = color
      glow = color ? createFlyoverNeon(color) : undefined
    }
    if (glow) {
      const { width, height } = vehicleNeonSize(bounds.width, bounds.height)
      ctx.save()
      ctx.globalAlpha = vehicleNeonAlpha(night)
      ctx.drawImage(glow, bounds.x + (bounds.width - width) / 2, -height / 2, width, height)
      ctx.restore()
    }
    if (bitmap) drawVehicleArtworkOnCanvas(ctx, car, false, validSkin, { bitmap, bounds })
    else drawVehicleArtworkOnCanvas(ctx, car, false, validSkin)
  }

  return drawCar
}

function createFlyoverNeon(paint: PaintColor): HTMLCanvasElement {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = VEHICLE_NEON_TEXTURE_SIZE
  const ctx = canvas.getContext('2d')
  if (!ctx) throw new Error('Could not create flyover neon texture')
  paintVehicleNeon(ctx, paint)
  return canvas
}

function createFlyoverTerrainPainter(path: TrackGeometry['path'], track: Track, lighting: LightingMode, environmentId: TrackEnvironmentId) {
  const night = lighting === 'night'
  const palette = getTrackEnvironment(environmentId)[lighting]
  const runs = buildHillRuns(track)
  // Cache actual water contour bounds once. No new geometry is compiled per frame.
  const waterRings = path.terrainSurface.contours
    .filter(contour => contour.kind === 'water' && contour.points.length >= 3)
    .map(({ points }) => {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (const point of points) {
        left = Math.min(left, point.x); right = Math.max(right, point.x)
        top = Math.min(top, point.y); bottom = Math.max(bottom, point.y)
      }
      return { points, left, right, top, bottom }
    })
  const bankBands = shorelineBands(palette, night)
  function drawTerrain(ctx: CanvasRenderingContext2D, player: Vector2, radius: number): void {
    const cellSize = track.terrain.cellSize
    for (const run of runs) drawTerrainRun(ctx, run, player, radius, cellSize)
    drawWaterContours(ctx, player, radius)
  }

  function drawTerrainRun(ctx: CanvasRenderingContext2D, run: typeof runs[number], player: Vector2, radius: number, cellSize: number): void {
    const x = run.column * cellSize, y = run.row * cellSize, width = run.count * cellSize
    if (x > player.x + radius || x + width < player.x - radius || Math.abs(y - player.y) > radius + cellSize) return
    ctx.fillStyle = palette.flyoverHill
    ctx.fillRect(x, y, width, cellSize)
    if (run.level > 1) {
      ctx.fillStyle = night ? 'rgba(20,18,14,.30)' : 'rgba(20,18,14,.24)'
      ctx.fillRect(x, y, width, cellSize)
    }
  }

  function drawWaterContours(ctx: CanvasRenderingContext2D, player: Vector2, radius: number): void {
    if (waterRings.length) {
      // Use complete rings and even-odd fill to preserve land islands inside
      // water. Paint only rings intersecting the overscanned preview window.
      ctx.beginPath()
      for (const ring of waterRings) {
        if (ring.left > player.x + radius || ring.right < player.x - radius ||
          ring.top > player.y + radius || ring.bottom < player.y - radius) continue
        traceClosedPolygon(ctx, ring.points)
      }
      ctx.fillStyle = palette.flyoverWater ?? (night ? '#183f52' : '#287c9c')
      ctx.fill('evenodd')
      ctx.lineJoin = 'round'
      for (const band of bankBands) {
        ctx.lineWidth = band.width
        ctx.strokeStyle = `#${band.color.toString(16).padStart(6, '0')}`
        ctx.globalAlpha = band.alpha
        ctx.stroke()
      }
      ctx.globalAlpha = 1
    }
  }

  return drawTerrain
}

// Draw directly from the shared sheets to avoid churning the canopy crop cache.
const flyoverAtlas: SceneryBitmapResolver = (frame, night) => getSceneryAtlas(frame, night)?.source

function createFlyoverSceneryPainter(track: Track, environmentId: TrackEnvironmentId, lighting: LightingMode) {
  const night = lighting === 'night'
  const treeFallback = environmentId === 'grass' ? getMeadowBitmapArt(night)?.tree : undefined
  const props = track.scenery ?? []
  let sceneryWindow = ''
  let scenery = buildSceneryRenderPlan(environmentId, [], lighting, { bounds: { left: 0, top: 0, right: 0, bottom: 0 } })
  const treeStride = Math.max(1, Math.ceil(track.trees.length / 350))
  const trees = track.trees.filter((_, index) => index % treeStride === 0)
    .map(tree => ({ ...tree, frame: raceTreeSpriteKind(tree) }))

  function drawScenery(
    ctx: CanvasRenderingContext2D, player: Vector2, radius: number, visible: (x: number, y: number) => boolean, rotation: number,
  ): void {
    const left = Math.floor((player.x - radius) / GROUND_TILE_SIZE)
    const right = Math.ceil((player.x + radius) / GROUND_TILE_SIZE)
    const top = Math.floor((player.y - radius) / GROUND_TILE_SIZE)
    const bottom = Math.ceil((player.y + radius) / GROUND_TILE_SIZE)
    const window = `${left}:${top}:${right}:${bottom}`
    if (window !== sceneryWindow) {
      sceneryWindow = window
      scenery = buildSceneryRenderPlan(environmentId, props, lighting, { bounds: {
        left: left * GROUND_TILE_SIZE, right: right * GROUND_TILE_SIZE,
        top: top * GROUND_TILE_SIZE, bottom: bottom * GROUND_TILE_SIZE,
      }, resolveBitmap: flyoverAtlas, includeContactShadows: false, includeRoofShadows: true })
    }
    drawSceneryPrimitives(ctx)
    drawScenerySprites(ctx, rotation)
    drawTrees(ctx, visible)
  }

  function drawSceneryPrimitives(ctx: CanvasRenderingContext2D): void {
    for (const primitive of scenery.primitives) {
      ctx.fillStyle = `#${primitive.color.toString(16).padStart(6, '0')}`
      ctx.globalAlpha = primitive.alpha ?? 1
      ctx.beginPath()
      if (primitive.kind === 'ellipse') {
        ctx.ellipse(primitive.x, primitive.y, primitive.radiusX, primitive.radiusY, primitive.rotation ?? 0, 0, Math.PI * 2)
      } else {
        traceClosedPolygon(ctx, primitive.points)
      }
      ctx.fill()
    }
    ctx.globalAlpha = 1
    ctx.globalAlpha = 1
  }

  function drawScenerySprites(ctx: CanvasRenderingContext2D, rotation: number): void {
    for (const sprite of scenery.sprites) {
      ctx.save()
      ctx.translate(sprite.x, sprite.y)
      ctx.rotate(sprite.upright ? 0 - rotation : sprite.rotation)
      if (sprite.mirrored) ctx.scale(-1, 1)
      const { x, y } = sceneryAtlasCell(sprite.frame)
      ctx.drawImage(sprite.image, x, y, SCENERY_SPRITE_SIZE, SCENERY_SPRITE_SIZE, -sprite.size / 2, -sprite.size / 2, sprite.size, sprite.size)
      ctx.restore()
    }
  }

  function drawTrees(ctx: CanvasRenderingContext2D, visible: (x: number, y: number) => boolean): void {
    for (const tree of trees) {
      if (!visible(tree.x, tree.y)) continue
      const size = TREE_SIZE * sceneryScale(tree)
      ctx.save()
      ctx.translate(tree.x, tree.y)
      ctx.rotate(sceneryRotation(tree))
      const treeBitmap = getSceneryBitmap(tree.frame, night) ?? treeFallback
      if (treeBitmap) {
        ctx.drawImage(treeBitmap, -size / 2, -size / 2, size, size)
      } else {
        const factor = size / 34
        ctx.fillStyle = night ? '#1b4738' : '#2c6b3c'
        ctx.beginPath(); ctx.arc(0, 0, size / 2, 0, Math.PI * 2); ctx.fill()
        ctx.fillStyle = night ? '#275642' : '#478c4c'
        ctx.beginPath(); ctx.arc(-5 * factor, -5 * factor, 10 * factor, 0, Math.PI * 2); ctx.fill()
      }
      ctx.restore()
    }
  }

  return drawScenery
}

interface FlyoverRoadSection {
  readonly a: RoadPathPoint
  readonly b: RoadPathPoint
  readonly start: number
  readonly end: number
  readonly sample: number
}

type RoadSectionHidden = (point: RoadPathPoint) => boolean

interface FlyoverRoadSampling {
  readonly blends: ReadonlyMap<number, RoadSurfaceBlend>
  readonly hidden?: RoadSectionHidden
}

const FLYOVER_ROAD_SECTION_TARGET = 1_200
const FLYOVER_CENTER_PAINT_WIDTH = 2
const FLYOVER_SECTION_MIDPOINT = .5
const BLEND_SECTION_RESERVE = { sectionsPerSample: 2, maxBudgetShare: .5 }
const NO_ROAD_BLENDS: ReadonlyMap<number, RoadSurfaceBlend> = new Map()

function roadSectionCount(path: RoadPath): number {
  return Math.max(0, path.points.length - (path.closed ? 0 : 1))
}

function flyoverSectionEnd(points: readonly RoadPathPoint[], start: number, end: number, { blends, hidden }: FlyoverRoadSampling): number {
  const first = points[start]
  if (!first || (!blends.size && !hidden)) return end
  if (blends.has(start)) return start + 1
  const initiallyHidden = hidden?.(first)
  for (let i = start + 1; i < end; i++) {
    if (blends.has(i)) return i
    const point = points[i]
    if (point && (point.surface !== first.surface || hidden?.(point) !== initiallyHidden)) return i
  }
  return end
}

function flyoverSectionHidden(points: readonly RoadPathPoint[], start: number, end: number, hidden?: RoadSectionHidden): boolean {
  if (!hidden) return false
  // Coarser sections still leave authored markings clear of center dashes.
  for (let index = start; index < end; index++) {
    const point = points[index]
    if (point && hidden(point)) return true
  }
  return false
}

function sampleFlyoverRoad(
  path: RoadPath, sampling: FlyoverRoadSampling, stride: number, budget: number, detailed: boolean,
): FlyoverRoadSection[] {
  const points = path.points
  const first = points[0]
  const seam = first && { ...first, distance: path.totalLength }
  const count = roadSectionCount(path)
  const sections: FlyoverRoadSection[] = []
  for (let start = 0; start < count && sections.length <= budget;) {
    const limit = Math.min(start + stride, count)
    const end = detailed ? flyoverSectionEnd(points, start, limit, sampling) : limit
    const a = points[start]
    const b = end === points.length ? seam : points[end]
    if (a && b && !flyoverSectionHidden(points, start, end, sampling.hidden)) {
      const sample = detailed ? start : Math.floor((start + end - 1) * FLYOVER_SECTION_MIDPOINT)
      sections.push({ a, b, start, end: end % points.length, sample })
    }
    start = end
  }
  return sections
}

function buildFlyoverRoadSections(path: RoadPath, sampling: FlyoverRoadSampling, budget: number): FlyoverRoadSection[] {
  const count = roadSectionCount(path)
  if (count <= budget) return sampleFlyoverRoad(path, sampling, 1, budget, true)
  // Leave room for exact blend sections when transitions are sparse.
  const reserve = sampling.blends.size * BLEND_SECTION_RESERVE.sectionsPerSample
  if (reserve <= budget * BLEND_SECTION_RESERVE.maxBudgetShare) {
    const detailed = sampleFlyoverRoad(path, sampling, Math.ceil(count / (budget - reserve)), budget, true)
    if (detailed.length <= budget) return detailed
  }
  // On dense courses, choose a representative material for each sampled
  // section rather than exceeding the overview budget at every join.
  return sampleFlyoverRoad(path, sampling, Math.ceil(count / budget), budget, false)
}

interface FlyoverRoadTheme {
  readonly environment: TrackEnvironmentId
  readonly night: boolean
  readonly walks: ReturnType<typeof citySidewalks>
  readonly roadStyles: ReturnType<typeof districtRoadStyles>
  readonly edgeStrips: ReturnType<typeof circuitEdgeStrips> | undefined
  readonly junctionMask: ReturnType<typeof junctionMarkingMask>
  readonly splitMouths: ReadonlySet<RoadPathPoint>
}

type FlyoverRoadPass = 'edge' | 'road'

interface FlyoverRoadFill {
  readonly section: FlyoverRoadSection
  readonly colors: Readonly<Record<FlyoverRoadPass, string>>
  readonly polygons?: Readonly<Record<FlyoverRoadPass, readonly Vector2[]>>
}

// Overlap interior cross-sections by less than a flyover pixel on each
// side, so separately antialiased polygons do not expose the road underlay.
const FLYOVER_ROAD_JOIN_OVERLAP = 2

function extendRoadCrossSection(sample: RoadRibbonSample, distance: number) {
  const offset = (point: Vector2) => ({
    x: point.x + sample.tangent.x * distance,
    y: point.y + sample.tangent.y * distance,
  })
  return {
    edgeLeft: offset(sample.edgeLeft), edgeRight: offset(sample.edgeRight),
    left: offset(sample.left), right: offset(sample.right),
  }
}

function flyoverRoadPolygons({ start, end }: FlyoverRoadSection, ribbon: readonly RoadRibbonSample[], closed: boolean) {
  const from = ribbon[start]
  const to = ribbon[end]
  if (!from || !to) throw new Error('Flyover road section does not match its ribbon')
  const a = extendRoadCrossSection(from, closed || start > 0 ? -FLYOVER_ROAD_JOIN_OVERLAP : 0)
  const b = extendRoadCrossSection(to, closed || end < ribbon.length - 1 ? FLYOVER_ROAD_JOIN_OVERLAP : 0)
  return {
    edge: [a.edgeLeft, b.edgeLeft, b.edgeRight, a.edgeRight],
    road: [a.left, b.left, b.right, a.right],
  }
}

function flyoverRoadColors(
  { a, sample }: FlyoverRoadSection, path: RoadPath, { environment, night, roadStyles }: FlyoverRoadTheme, blends: ReadonlyMap<number, RoadSurfaceBlend>,
) {
  const center = path.points[sample] ?? a
  const palette = roadColorsForEnvironment(center.surface, environment)
  const blend = blends.get(sample)
  const length = (path.points[sample + 1]?.distance ?? path.totalLength) - center.distance
  const color = (key: RoadBlendColorKey) => blend
    ? roadBlendCss(blend, length, environment, key)
    : palette[key]
  const base = color(night ? 'nightRoad' : 'road')
  const district = isGroundLevelAsphalt(center) ? roadStyles?.(center) : undefined
  const road = district ? `#${districtRoadColor(Number.parseInt(base.slice(1), RGB.radix), district, night).toString(RGB.radix).padStart(RGB.digits, '0')}` : base
  return { edge: color(night ? 'nightEdge' : 'edge'), road }
}

function flyoverSectionTouchesMouth(section: FlyoverRoadSection, path: RoadPath, mouths: ReadonlySet<RoadPathPoint>): boolean {
  if (!mouths.size) return false
  const end = section.end || path.points.length
  return flyoverSectionHidden(path.points, section.start, end, point => mouths.has(point))
}

function prepareFlyoverEdgePaint(
  section: FlyoverRoadSection, path: RoadPath, ribbon: readonly RoadRibbonSample[],
  { edgeStrips, splitMouths }: FlyoverRoadTheme,
) {
  const from = ribbon[section.start]
  const to = ribbon[section.end]
  if (!from || !to) throw new Error('Flyover marking does not match its ribbon')
  // For large courses the same representative material drives both the road
  // fill and its paint; geometry continues to follow the sampled ribbon.
  const sample = path.points[section.sample] ?? section.a
  const crossesMouth = flyoverSectionTouchesMouth(section, path, splitMouths)
  const polygons = !crossesMouth && isGroundLevelAsphalt(sample) && edgeStrips ? edgeStrips({
    from: section.a,
    to: path.points[section.end] ?? section.b,
    road: [from.left, to.left, to.right, from.right],
  }) : []
  return { section, polygons }
}

function prepareFlyoverCenterPaint(sections: readonly FlyoverRoadSection[], path: RoadPath, theme: FlyoverRoadTheme) {
  return sections.flatMap(section => {
    const point = path.points[section.sample] ?? section.a
    const style = theme.environment === 'kids-room' ? kidsRoomRoadDash(point.surface) : undefined
    const width = style?.width ?? FLYOVER_CENTER_PAINT_WIDTH
    if (theme.edgeStrips && isGroundLevelAsphalt(point)) return []
    if (flyoverSectionTouchesMouth(section, path, theme.splitMouths)) return []
    if (theme.junctionMask(section.a, section.b, width)) return []
    return [{
      section, width, alpha: style?.alpha ?? 1,
      color: roadColorsForEnvironment(point.surface, theme.environment)[theme.night ? 'nightStripe' : 'stripe'],
    }]
  })
}

function drawFlyoverRoadBase(ctx: CanvasRenderingContext2D, fills: readonly FlyoverRoadFill[], visible: (x: number, y: number) => boolean): void {
  for (const pass of ['edge', 'road'] as const) {
    ctx.lineWidth = pass === 'edge' ? ROAD_GEOMETRY.edgeWidth : ROAD_GEOMETRY.surfaceWidth
    for (const fill of fills) {
      if (isRoadSectionVisible(fill.section, visible)) drawFlyoverRoadFill(ctx, fill, pass)
    }
  }
}

function prepareFlyoverRoad(
  path: RoadPath, theme: FlyoverRoadTheme, budget: number, sourceRibbon?: readonly RoadRibbonSample[], hidden?: RoadSectionHidden,
) {
  const first = path.points[0]
  const mixed = path.points.some(point => point.surface !== first?.surface)
  const blends = mixed ? roadSurfaceBlends(path) : NO_ROAD_BLENDS
  const sampling = { blends }
  const sections = buildFlyoverRoadSections(path, sampling, budget)
  // Rounded strokes overlap by half the road width and hide neighboring colors.
  const polygonFills = mixed || Boolean(theme.roadStyles)
  const ribbon = polygonFills || theme.edgeStrips ? sourceRibbon ?? buildRoadRibbon(path) : undefined
  const fills: readonly FlyoverRoadFill[] = sections.map(section => ({
    section,
    colors: flyoverRoadColors(section, path, theme, blends),
    ...(polygonFills && ribbon ? { polygons: flyoverRoadPolygons(section, ribbon, path.closed) } : {}),
  }))
  const walks = ribbon && theme.walks ? prepareWalks(sections, ribbon, theme.walks, theme.night) : []
  const stripeSections = hidden ? buildFlyoverRoadSections(path, { ...sampling, hidden }, budget) : sections
  const stripes = prepareFlyoverCenterPaint(stripeSections, path, theme)
  const strips = theme.edgeStrips
  const edges = ribbon && strips
    ? sections.map(section => prepareFlyoverEdgePaint(section, path, ribbon, theme)).filter(edge => edge.polygons.length)
    : []
  return { fills, stripes, edges, walks }
}

const RGB = { redShift: 16, greenShift: 8, mask: 0xff, radix: 16, digits: 6 }

function createFlyoverDecorationPainter(marks: readonly DecorationMark[]) {
  const prepared = marks.map(({ bounds, polygons }) => ({
    bounds,
    polygons: polygons.map(({ color, alpha, points }) => ({
      points,
      fill: `rgba(${color >> RGB.redShift},${(color >> RGB.greenShift) & RGB.mask},${color & RGB.mask},${alpha})`,
    })),
  }))
  return (ctx: CanvasRenderingContext2D, view: GroundViewport): void => {
    if (!prepared.length) return
    const viewport = groundViewportBounds(view)
    for (const { bounds, polygons } of prepared) {
      if (!boundsVisible(bounds, viewport)) continue
      for (const { points, fill } of polygons) {
        ctx.fillStyle = fill
        ctx.beginPath()
        traceClosedPolygon(ctx, points)
        ctx.fill()
      }
    }
  }
}

function drawFlyoverRoadFill(ctx: CanvasRenderingContext2D, { section, colors, polygons }: FlyoverRoadFill, pass: FlyoverRoadPass): void {
  ctx.beginPath()
  if (polygons) {
    ctx.fillStyle = colors[pass]
    traceClosedPolygon(ctx, polygons[pass])
    ctx.fill()
  } else {
    ctx.strokeStyle = colors[pass]
    ctx.moveTo(section.a.x, section.a.y)
    ctx.lineTo(section.b.x, section.b.y)
    ctx.stroke()
  }
}

function isRoadSectionVisible({ a, b }: FlyoverRoadSection, visible: (x: number, y: number) => boolean): boolean {
  return visible(a.x, a.y) || visible(b.x, b.y)
}

function drawFlyoverEdgePaint(
  ctx: CanvasRenderingContext2D, edges: readonly ReturnType<typeof prepareFlyoverEdgePaint>[],
  visible: (x: number, y: number) => boolean, night: boolean,
): void {
  if (!edges.length) return
  ctx.fillStyle = circuitEdgePaintColor(night)
  ctx.beginPath()
  for (const { section, polygons } of edges) {
    if (!isRoadSectionVisible(section, visible)) continue
    for (const polygon of polygons) traceClosedPolygon(ctx, polygon)
  }
  ctx.fill()
}

function prepareWalks(sections: readonly FlyoverRoadSection[], ribbon: readonly RoadRibbonSample[], walks: NonNullable<FlyoverRoadTheme['walks']>, night: boolean) {
  const promenade = overviewPromenade(night)
  return sections.flatMap(section => {
    const from = ribbon[section.start], to = ribbon[section.end]
    if (!from || !to) return []
    const edge = [from.edgeLeft, to.edgeLeft, to.edgeRight, from.edgeRight] as const
    const strips = walks.overview({ from: from.center, to: to.center, edge }, night)
    if (!strips.length) return []
    const fixtures = strips.flatMap(strip => strip.kind === 'desert-strip'
      ? promenade(section.a.distance, section.b.distance, strip.points, strip.litAt) : [])
    return [{ section, strips, fixtures }]
  })
}

function drawWalks(ctx: CanvasRenderingContext2D, walks: ReturnType<typeof prepareWalks>, decorated: ReturnType<typeof prepareWalks>, visible: (x: number, y: number) => boolean, land?: Path2D) {
  if (!walks.length) return
  ctx.save()
  if (land) ctx.clip(land, 'evenodd')
  for (const { section, strips } of walks) {
    if (!isRoadSectionVisible(section, visible)) continue
    for (const { points, fill } of strips) {
      ctx.fillStyle = fill
      ctx.beginPath()
      traceClosedPolygon(ctx, points)
      ctx.fill()
    }
  }
  for (const { section, fixtures } of decorated) {
    if (!isRoadSectionVisible(section, visible)) continue
    for (const { image, x, y } of fixtures) ctx.drawImage(image, x, y)
  }
  ctx.restore()
}

function createFlyoverRoadPainter(geometry: TrackGeometry, track: Track, environment: TrackEnvironmentId, night: boolean) {
  const points = track.points
  const path = geometry.path
  const zones = roadsideZones(environment, activeSceneryZones(track))
  const bitmap = environment === 'kids-room' ? createKidsRoomFlyoverRoadTiles(geometry, night, zones) : undefined
  const theme: FlyoverRoadTheme = {
    environment, night,
    roadStyles: districtRoadStyles(environment === 'cityscape' ? zones : undefined), walks: environment === 'kids-room' ? undefined : citySidewalks(zones),
    edgeStrips: usesCircuitEdgePaint(environment) ? circuitEdgeStrips(path) : undefined,
    junctionMask: junctionMarkingMask(path),
    splitMouths: circuitEdgePaintMouths(path),
  }
  const hidden = points.some(point => point.decoration !== undefined)
    ? (point: RoadPathPoint) => roadDecorationReplacesStripe(point, points)
    : undefined
  const paths = [path, ...(path.splits?.map(arm => arm.path) ?? [])]
  const total = paths.reduce((count, arm) => count + roadSectionCount(arm), 0)
  // Share the cap with split arms and reserve at least one section for each path.
  const sharedBudget = FLYOVER_ROAD_SECTION_TARGET - paths.length
  const roads = paths.map((arm, index) => {
    const count = roadSectionCount(arm)
    const budget = total <= FLYOVER_ROAD_SECTION_TARGET ? count : 1 + Math.floor(count / total * sharedBudget)
    return prepareFlyoverRoad(arm, theme, budget, index === 0 ? geometry.ribbon : undefined, index === 0 ? hidden : undefined)
  })
  const walks = roads.flatMap(road => road.walks)
  const decorated = walks.filter(walk => walk.fixtures.length)
  const land = walks.length ? shoulderLandClip(geometry, DOWNTOWN_WALK_WIDTH) : undefined
  const fills = roads.flatMap(road => road.fills)
  const stripes = roads.flatMap(road => road.stripes)
  const edges = roads.flatMap(road => road.edges)
  const drawDecorations = createFlyoverDecorationPainter(buildRoadDecorations(geometry, points, night))

  return (ctx: CanvasRenderingContext2D, visible: (x: number, y: number) => boolean, view: GroundViewport): void => {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    const tiles = bitmap?.visible(view)
    if (bitmap && tiles?.length) {
      for (const tile of tiles) ctx.drawImage(bitmap.image(tile), tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
    } else {
      drawWalks(ctx, walks, decorated, visible, land)
      drawFlyoverRoadBase(ctx, fills, visible)
      drawFlyoverEdgePaint(ctx, edges, visible, night)
    }
    // Road markings and warm pools make the direction and night scene readable at small sizes.
    ctx.setLineDash([20, 26])
    for (const { section, color, width, alpha } of stripes) {
      if (!isRoadSectionVisible(section, visible)) continue
      ctx.lineWidth = width
      ctx.globalAlpha = alpha
      ctx.strokeStyle = color
      ctx.lineDashOffset = -section.a.distance
      ctx.beginPath(); ctx.moveTo(section.a.x, section.a.y); ctx.lineTo(section.b.x, section.b.y); ctx.stroke()
    }
    ctx.globalAlpha = 1
    ctx.setLineDash([])
    drawDecorations(ctx, view)
  }
}

function createFlyoverLandmarkPainter(geometry: TrackGeometry, environmentId: TrackEnvironmentId, night: boolean, pointAt: (distance: number) => Vector2) {
  const path = geometry.path
  const bridge = buildBridgePresentation(geometry, 'local-ground')
    .filter(primitive => primitive.kind !== 'shadow-soft' && primitive.kind !== 'shadow-core')
    .map(primitive => ({
      points: 'polygon' in primitive ? primitive.polygon : [primitive.start, primitive.end],
      commands: bridgePaintCommands(primitive, environmentId, night, false, path.closed ? path.totalLength : undefined),
    }))
  const lampSpacing = Math.max(180, path.totalLength / 180)
  const lamps: Vector2[] = []
  if (night) {
    for (let at = 0; at < path.totalLength; at += lampSpacing) lamps.push(pointAt(at))
  }

  function drawLandmarks(ctx: CanvasRenderingContext2D, visible: (x: number, y: number) => boolean): void {
    // Keep canonical bridge shapes and themed materials without bitmap bakes.
    for (const item of bridge) {
      if (item.points.some(p => visible(p.x, p.y))) paintBridgeCanvas(ctx, item.commands)
    }
    if (night && path.totalLength > 0) {
      for (const lamp of lamps) {
        if (!visible(lamp.x, lamp.y)) continue
        const glow = ctx.createRadialGradient(lamp.x, lamp.y, 0, lamp.x, lamp.y, 95)
        glow.addColorStop(0, 'rgba(255, 200, 100, .17)')
        glow.addColorStop(1, 'rgba(255, 200, 100, 0)')
        ctx.fillStyle = glow
        ctx.beginPath(); ctx.arc(lamp.x, lamp.y, 95, 0, Math.PI * 2); ctx.fill()
      }
    }
    const start = geometry.start
    if (visible(start.position.x, start.position.y)) {
      ctx.save()
      ctx.translate(start.position.x, start.position.y)
      ctx.rotate(Math.atan2(start.tangent.y, start.tangent.x))
      ctx.fillStyle = '#f6f2e5'
      ctx.fillRect(-3, -ROAD_GEOMETRY.surfaceWidth / 2, 6, ROAD_GEOMETRY.surfaceWidth)
      ctx.restore()
    }
  }

  return drawLandmarks
}
