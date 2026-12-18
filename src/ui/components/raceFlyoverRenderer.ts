import { resolvePaintNeon, type PaintChoice, type PaintColor } from '@/domain/progression/carPaint'
import { VINTAGE_SKIN_ID, VEHICLE_SKINS, type VehicleSkinId } from '@/domain/progression/vehicleSkins'
import { TREE_SIZE, sceneryScale, sceneryRotation } from '@/domain/track/sceneryTransform'
import { ROAD_GEOMETRY } from '@/domain/config'
import { roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { shorelineBands } from '@/presentation/environments/shorelineMaterials'
import { buildBridgePresentation } from '@/phaser/rendering/bridgeRenderer'
import { bridgePaintCommands, paintBridgeCanvas } from '@/presentation/environments/bridgeMaterials'
import { getMeadowBitmapArt } from '@/presentation/environments/meadowBitmapArt'
import { getNightHeadlightBeam, NIGHT_HEADLIGHT } from '@/presentation/nightLighting'
import { getVehicleBodyBitmap, SEASONAL_VEHICLE_ART, vehicleBitmapBounds } from '@/presentation/vehicleBitmapArt'
import { paintVehicleNeon, VEHICLE_NEON_TEXTURE_SIZE, vehicleNeonAlpha, vehicleNeonSize } from '@/presentation/vehicleNeon'
import { createPaintedVehicleBitmap } from '@/presentation/vehiclePaintArt'
import { drawVehicleArtworkOnCanvas, VEHICLE_VISUAL_SCALE } from '@/presentation/vehicleArtwork'
import type { CarId, LightingMode, Track, Vector2 } from '@/domain/model'
import type { RoadPathPoint } from '@/domain/track/pathBuilder'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import { getTrackEnvironment } from '@/presentation/environments'
import { normalizeTrackEnvironmentId, type TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { buildSceneryRenderPlan } from '@/presentation/environments/sceneryPresentation'
import { getSceneryBitmap, treeSpriteKind } from '@/presentation/environments/sceneryBitmapArt'
import { GRASS_TILE_PADDING } from '@/presentation/environments/grassTileImage'
import { getEnvironmentTileImage } from '@/presentation/environments/environmentTileImage'
import {
  GROUND_TILE_SIZE,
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
      getEnvironmentTileImage(environmentId, tile.variant, night),
      tile.x * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
      tile.y * GROUND_TILE_SIZE - GRASS_TILE_PADDING,
    )
  }
}

function buildTerrainRuns(track: Track) {
  // Merge adjacent authored terrain cells into short rows to preserve large shapes
  // without painting tens of thousands of individual tiles per animation frame.
  const terrain = track.terrain.cells.map(cell => ({
    ...cell,
    // Legacy cells are level one; newer authored cells retain their nominal level.
    level: cell.kind === 'hill'
      ? (cell as typeof cell & { readonly level?: number }).level ?? 1
      : 0,
  })).sort((a, b) => a.kind.localeCompare(b.kind) || a.level - b.level || a.row - b.row || a.column - b.column)
  const runs: { kind: 'hill' | 'water'; level: number; row: number; column: number; count: number }[] = []
  for (const cell of terrain) {
    const last = runs[runs.length - 1]
    if (last && last.kind === cell.kind && last.level === cell.level && last.row === cell.row && last.column + last.count === cell.column) last.count++
    else runs.push({ kind: cell.kind, level: cell.level, row: cell.row, column: cell.column, count: 1 })
  }
  return runs
}

/** Preview-only presentation: no race bitmap baking or cast shadows.
 * Prepared terrain, road and scenery do not depend on the selected car. */
export function createRaceFlyoverRenderer(
  geometry: TrackGeometry,
  track: Track,
  lighting: LightingMode,
): (ctx: CanvasRenderingContext2D, width: number, height: number, options: {
  elapsedSeconds: number
  car: CarId
  ghost: boolean
  vintage?: boolean | undefined
  skin?: VehicleSkinId | undefined
  paint?: PaintChoice | undefined
  neonColor?: PaintColor | undefined
}) => void {
  const path = geometry.path
  const direction = geometry.start.reversed ? -1 : 1
  const night = lighting === 'night'
  const environmentId = normalizeTrackEnvironmentId(track.environmentId)
  const palette = getTrackEnvironment(environmentId)[lighting]
  const { pointAt, position } = createFlyoverRoute(geometry)
  const drawCar = createFlyoverCarPainter(night)
  const drawTerrain = createFlyoverTerrainPainter(path, track, lighting, environmentId)
  const drawRoad = createFlyoverRoadPainter(path, environmentId, night)
  const drawScenery = createFlyoverSceneryPainter(track, environmentId, lighting)
  const drawLandmarks = createFlyoverLandmarkPainter(geometry, environmentId, night, pointAt)
  function drawFrame(ctx: CanvasRenderingContext2D, width: number, height: number, { elapsedSeconds, car, ghost, vintage = false, skin, paint = 'factory', neonColor }: {
    elapsedSeconds: number; car: CarId; ghost: boolean; vintage?: boolean | undefined; skin?: VehicleSkinId | undefined; paint?: PaintChoice | undefined; neonColor?: PaintColor | undefined
  }): void {
    if (width <= 0 || height <= 0) return
    const travel = 45 + Math.max(0, elapsedSeconds) * 70
    const routeLength = Math.abs((geometry.finish?.distance ?? geometry.start.distance) - geometry.start.distance)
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

    drawTerrain(ctx, player, radius)
    drawRoad(ctx, visible)
    drawScenery(ctx, player, radius, visible)
    drawLandmarks(ctx, visible)
    if (!ghost) {
      drawCar(ctx, position(distance + direction * 100), car === 'red' ? 'yellow' : 'red', -14)
      drawCar(ctx, position(distance - direction * 95), car === 'green' ? 'blue' : 'green', 14)
    }
    drawCar(ctx, player, car, 0, { skin: skin ?? (vintage ? VINTAGE_SKIN_ID : undefined), paint, neonColor })
    ctx.restore()
  }
  return (ctx, width, height, options) => drawFrame(ctx, width, height, options)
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

interface FlyoverAppearance {
  skin: VehicleSkinId | undefined
  paint: PaintChoice
  neonColor: PaintColor | undefined
}

function createFlyoverCarPainter(night: boolean) {
  let cachedKey = ''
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

  function drawPlayer(ctx: CanvasRenderingContext2D, car: CarId, { skin, paint, neonColor }: FlyoverAppearance): void {
    const validSkin = skin && VEHICLE_SKINS[skin].car === car ? skin : undefined
    const key = `${car}:${validSkin ?? ''}:${paint}`
    if (key !== cachedKey) {
      cachedKey = key
      const image = getVehicleBodyBitmap(car, validSkin)
      bitmap = image && paint !== 'factory' ? createPaintedVehicleBitmap(image, car, paint, { skin: validSkin, night }) : undefined
    }
    const bounds = validSkin ? SEASONAL_VEHICLE_ART[validSkin].bounds() : vehicleBitmapBounds(car)
    const color = resolvePaintNeon(car, paint, neonColor)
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
  const runs = buildTerrainRuns(track)
  // Cache actual water contour bounds once. No new geometry is compiled per frame.
  const waterRings = palette.shorelineBands ? path.terrainSurface.contours
    .filter(contour => contour.kind === 'water' && contour.points.length >= 3)
    .map(({ points }) => {
      let left = Infinity, right = -Infinity, top = Infinity, bottom = -Infinity
      for (const point of points) {
        left = Math.min(left, point.x); right = Math.max(right, point.x)
        top = Math.min(top, point.y); bottom = Math.max(bottom, point.y)
      }
      return { points, left, right, top, bottom }
    }) : []
  const bankBands = shorelineBands(palette, night)
  function drawTerrain(ctx: CanvasRenderingContext2D, player: Vector2, radius: number): void {
    const cellSize = track.terrain.cellSize
    for (const run of runs) drawTerrainRun(ctx, run, player, radius, cellSize)
    drawWaterContours(ctx, player, radius)
  }

  function drawTerrainRun(ctx: CanvasRenderingContext2D, run: typeof runs[number], player: Vector2, radius: number, cellSize: number): void {
    if (palette.shorelineBands && run.kind === 'water') return
    const x = run.column * cellSize, y = run.row * cellSize, width = run.count * cellSize
    if (x > player.x + radius || x + width < player.x - radius || Math.abs(y - player.y) > radius + cellSize) return
    ctx.fillStyle = run.kind === 'water' ? (palette.flyoverWater ?? (night ? '#214b5c' : '#4d9cb1')) : palette.flyoverHill
    ctx.fillRect(x, y, width, cellSize)
    if (run.kind === 'hill' && run.level > 1) {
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
      ctx.fillStyle = night ? '#183f52' : '#287c9c'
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

function createFlyoverSceneryPainter(track: Track, environmentId: TrackEnvironmentId, lighting: LightingMode) {
  const night = lighting === 'night'
  const treeFallback = environmentId === 'grass' ? getMeadowBitmapArt(night)?.tree : undefined
  const props = track.scenery ?? []
  let sceneryWindow = ''
  let scenery = buildSceneryRenderPlan(environmentId, [], lighting, { bounds: { left: 0, top: 0, right: 0, bottom: 0 } })
  const treeStride = Math.max(1, Math.ceil(track.trees.length / 350))
  const trees = track.trees.filter((_, index) => index % treeStride === 0)

  function drawScenery(
    ctx: CanvasRenderingContext2D, player: Vector2, radius: number, visible: (x: number, y: number) => boolean,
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
      }, resolveBitmap: undefined, isForeground: undefined, includeContactShadows: false })
    }
    drawSceneryPrimitives(ctx)
    drawScenerySprites(ctx)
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

  function drawScenerySprites(ctx: CanvasRenderingContext2D): void {
    for (const sprite of scenery.sprites) {
      ctx.save()
      ctx.translate(sprite.x, sprite.y)
      ctx.rotate(sprite.rotation)
      ctx.drawImage(sprite.image, -sprite.size / 2, -sprite.size / 2, sprite.size, sprite.size)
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
      const treeBitmap = getSceneryBitmap(treeSpriteKind(tree.season), night) ?? treeFallback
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

function createFlyoverRoadPainter(path: TrackGeometry['path'], environmentId: TrackEnvironmentId, night: boolean) {
  const points = path.points
  const stride = Math.max(1, Math.ceil(points.length / 1200))
  const sections: { a: RoadPathPoint; b: RoadPathPoint }[] = []
  for (let i = 0; i < points.length - 1; i += stride) {
    const a = points[i]
    const b = points[Math.min(i + stride, points.length - 1)]
    if (a && b) sections.push({ a, b })
  }
  if (path.closed && points.length > 1) {
    const a = points[points.length - 1]
    const b = points[0]
    if (a && b) sections.push({ a, b: { ...b, distance: path.totalLength } })
  }
  function drawRoad(ctx: CanvasRenderingContext2D, visible: (x: number, y: number) => boolean): void {
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const edge of [true, false]) {
      for (const section of sections) drawRoadSection(ctx, section, visible, edge)
    }
    // Road markings and warm pools make the direction and night scene readable at small sizes.
    ctx.setLineDash([20, 26])
    ctx.lineWidth = 2
    for (const section of sections) drawRoadStripe(ctx, section, visible)
    ctx.setLineDash([])
  }

  function drawRoadSection(ctx: CanvasRenderingContext2D, section: { a: RoadPathPoint; b: RoadPathPoint }, visible: (x: number, y: number) => boolean, edge: boolean): void {
    if (!isRoadSectionVisible(section, visible)) return
    const spec = roadColorsForEnvironment(section.a.surface, environmentId)
    ctx.beginPath(); ctx.moveTo(section.a.x, section.a.y); ctx.lineTo(section.b.x, section.b.y)
    ctx.lineWidth = edge ? ROAD_GEOMETRY.edgeWidth : ROAD_GEOMETRY.surfaceWidth
    ctx.strokeStyle = edge ? (night ? spec.nightEdge : spec.edge) : (night ? spec.nightRoad : spec.road)
    ctx.stroke()
  }

  function drawRoadStripe(ctx: CanvasRenderingContext2D, section: { a: RoadPathPoint; b: RoadPathPoint }, visible: (x: number, y: number) => boolean): void {
    if (!isRoadSectionVisible(section, visible)) return
    const spec = roadColorsForEnvironment(section.a.surface, environmentId)
    ctx.strokeStyle = night ? spec.nightStripe : spec.stripe
    ctx.lineDashOffset = -section.a.distance
    ctx.beginPath(); ctx.moveTo(section.a.x, section.a.y); ctx.lineTo(section.b.x, section.b.y); ctx.stroke()
  }

  function isRoadSectionVisible(section: { a: RoadPathPoint; b: RoadPathPoint }, visible: (x: number, y: number) => boolean): boolean {
    return visible(section.a.x, section.a.y) || visible(section.b.x, section.b.y)
  }

  return drawRoad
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
