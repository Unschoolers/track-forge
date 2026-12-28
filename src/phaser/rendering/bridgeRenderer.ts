import { roadSurfaceBlends } from '@/presentation/environments/roadSurfaceBlend'
import type Phaser from 'phaser'
import {
  ROAD_GEOMETRY,
  WORLD_ELEVATION,
} from '@/domain/config'
import { clamp } from '@/domain/geometry/math'
import type { SurfaceId, Vector2 } from '@/domain/model'
import type { RoadRibbonSample, TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { bridgePaintCommands, bridgeRailTrimPoint, bridgeRimPoint, type BridgePaintCommand } from '@/presentation/environments/bridgeMaterials'
import { distanceFromJumpLip, type RoadSurfaceSample } from '@/domain/track/roadSurface'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import {
  projectSunShadow,
  projectSunShadowOntoLocalGround,
  projectSunShadowOntoTerrain,
  type TrackShadowMode,
  WORLD_LIGHTING,
} from '@/phaser/rendering/lighting'

import { BRIDGE_PIER_FOOT_RADIUS, type BridgePrimitive, type BridgePolygonPrimitive, type BridgePrimitiveBase } from '@/presentation/environments/bridgePrimitives'
export type { BridgePrimitive, BridgePolygonPrimitive, BridgeLinePrimitive } from '@/presentation/environments/bridgePrimitives'

export interface BridgeRenderPasses {
  readonly underlay: readonly BridgePrimitive[]
  readonly rampApproach: readonly BridgePrimitive[]
  readonly deck: readonly BridgePrimitive[]
  readonly walls: readonly BridgePrimitive[]
}

/** Partitions presentation data into the renderer's depth passes without
 * changing item order within a pass or allowing a primitive into two passes. */
export function bridgeRenderPasses(primitives: readonly BridgePrimitive[]): BridgeRenderPasses {
  const underlay: BridgePrimitive[] = []
  const rampApproach: BridgePrimitive[] = []
  const deck: BridgePrimitive[] = []
  const walls: BridgePrimitive[] = []
  for (const primitive of primitives) {
    if (primitive.kind === 'wall') walls.push(primitive)
    else if (isUnderlayPrimitive(primitive)) underlay.push(primitive)
    else if (primitive.rampApproach) rampApproach.push(primitive)
    else deck.push(primitive)
  }
  return { underlay, rampApproach, deck, walls }
}

export interface BridgeSpatialBatch {
  readonly items: readonly BridgePrimitive[]
  readonly bounds: WorldBounds
}

/** Groups consecutive bridge commands so batching cannot change painter order. */
export function chunkBridgePrimitives(
  primitives: readonly BridgePrimitive[],
  size = 64,
): readonly BridgeSpatialBatch[] {
  if (!Number.isInteger(size) || size < 1) throw new RangeError('Chunk size must be a positive integer')
  const batches: BridgeSpatialBatch[] = []
  for (let start = 0; start < primitives.length; start += size) {
    const items = primitives.slice(start, start + size)
    let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
    for (const item of items) {
      const points = 'polygon' in item ? item.polygon : [item.start, item.end]
      for (const point of points) {
        left = Math.min(left, point.x)
        top = Math.min(top, point.y)
        right = Math.max(right, point.x)
        bottom = Math.max(bottom, point.y)
      }
    }
    // Rails, bevels, and shadow softness can extend beyond the base primitive.
    batches.push({ items, bounds: { left: left - BRIDGE_PIER_FOOT_RADIUS, top: top - BRIDGE_PIER_FOOT_RADIUS, right: right + BRIDGE_PIER_FOOT_RADIUS, bottom: bottom + BRIDGE_PIER_FOOT_RADIUS } })
  }
  return batches
}

const presentationCaches: Record<TrackShadowMode, WeakMap<TrackGeometry, readonly BridgePrimitive[]>> = {
  terrain: new WeakMap(),
  'local-ground': new WeakMap(),
}

function shadowDistance(height: number, scale = 1): number {
  return (
    height *
    WORLD_LIGHTING.shadowLengthPerHeight *
    scale
  )
}

function elevationBase(
  surface: SurfaceId,
  deckHeight: number,
  terrainHeight: number,
  projectedDistance: number,
): BridgePrimitiveBase {
  return {
    surface,
    projectedDistance,
    deckHeight,
    terrainHeight,
  }
}

export function buildBridgePresentation(
  geometry: TrackGeometry,
  shadowMode: TrackShadowMode = 'terrain',
): readonly BridgePrimitive[] {
  const cached = presentationCaches[shadowMode].get(geometry)
  if (cached) return cached
  const work = prepareBridgePresentation(geometry, shadowMode)
  let step = work.next()
  while (!step.done) step = work.next()
  return step.value
}

export type BridgeDeckOcclusion = (position: Vector2 & { readonly z: number }) => boolean

const deckOcclusionCache = new WeakMap<TrackGeometry, BridgeDeckOcclusion>()

export function getBridgeDeckOcclusion(geometry: TrackGeometry): BridgeDeckOcclusion {
  buildBridgePresentation(geometry)
  return deckOcclusionCache.get(geometry) ?? (() => false)
}

function deckCell(coordinate: number): number {
  return Math.floor(coordinate / ROAD_GEOMETRY.edgeWidth)
}

function indexBridgeDeck(
  cells: Map<string, BridgePolygonPrimitive[]>,
  deck: BridgePolygonPrimitive,
): void {
  const xs = deck.polygon.map(({ x }) => deckCell(x))
  const ys = deck.polygon.map(({ y }) => deckCell(y))
  const right = Math.max(...xs)
  const bottom = Math.max(...ys)
  for (let x = Math.min(...xs); x <= right; x++) {
    for (let y = Math.min(...ys); y <= bottom; y++) {
      const key = `${x}:${y}`
      const cell = cells.get(key)
      if (cell) cell.push(deck)
      else cells.set(key, [deck])
    }
  }
}

function deckHeightAt(deck: BridgePolygonPrimitive, point: Vector2): number {
  const [leftStart, leftEnd, rightEnd, rightStart] = deck.polygon
  const startX = (leftStart.x + rightStart.x) / 2
  const startY = (leftStart.y + rightStart.y) / 2
  const dx = (leftEnd.x + rightEnd.x) / 2 - startX
  const dy = (leftEnd.y + rightEnd.y) / 2 - startY
  const lengthSquared = dx * dx + dy * dy
  const ratio = lengthSquared > 0
    ? clamp(((point.x - startX) * dx + (point.y - startY) * dy) / lengthSquared, 0, 1)
    : 0
  const [startHeight, endHeight] = deck.deckHeights
  return startHeight + (endHeight - startHeight) * ratio
}

function containsDeckPoint(
  [a, b, c, d]: BridgePolygonPrimitive['polygon'],
  point: Vector2,
): boolean {
  const crossesRay = (start: Vector2, end: Vector2) =>
    (start.y > point.y) !== (end.y > point.y) &&
    point.x < start.x + (end.x - start.x) * (point.y - start.y) / (end.y - start.y)
  const crossings = Number(crossesRay(a, b)) + Number(crossesRay(b, c)) +
    Number(crossesRay(c, d)) + Number(crossesRay(d, a))
  return crossings % 2 === 1
}

const MIN_VISIBLE_BRIDGE_HEIGHT = 0.005
const BRIDGE_WALL_CLEARANCE = ROAD_GEOMETRY.bridgeWallClearance * WORLD_ELEVATION.levelHeight

function bridgeSectionRoads(path: TrackGeometry['path'], index: number) {
  const nextIndex = path.closed ? (index + 1) % path.points.length : index + 1
  const current = path.points[index]
  const next = path.points[nextIndex]
  if (!current || !next || (current.structure !== 'overpass' &&
    next.structure !== 'overpass' && current.structure !== 'jump')) return undefined
  const jump = current.structure === 'jump'
  const endsAtJumpLip = jump && next.structure !== 'jump'
  const currentRoad = path.roadSurface.at(index)
  const nextRoad = endsAtJumpLip ? path.roadSurface.atSegmentEnd(index) : path.roadSurface.at(nextIndex)
  const currentHeight = currentRoad.structureHeight
  const nextHeight = nextRoad.structureHeight
  if (Math.max(currentHeight, nextHeight) <= MIN_VISIBLE_BRIDGE_HEIGHT) return undefined
  // A car can overlap the ramp before its center reaches the deck layer.
  const rampApproach = Math.min(currentHeight, nextHeight) < BRIDGE_WALL_CLEARANCE
  return { nextIndex, jump, endsAtJumpLip, currentRoad, nextRoad, currentHeight, nextHeight, rampApproach }
}

/** Visible road pass for the segment beginning at this sampled path index. */
export function bridgeSectionLayer(path: TrackGeometry['path'], index: number): 'approach' | 'deck' | undefined {
  const roads = bridgeSectionRoads(path, index)
  if (!roads) return undefined
  return roads.rampApproach ? 'approach' : 'deck'
}

function shouldRenderBridgePillar(
  currentHeight: number,
  nextHeight: number,
  currentDistance: number,
  nextDistance: number,
): boolean {
  return currentHeight >= WORLD_ELEVATION.levelHeight * 0.99 &&
    nextHeight >= WORLD_ELEVATION.levelHeight * 0.99 &&
    Math.floor(currentDistance / ROAD_GEOMETRY.bridgePillarSpacing) !==
      Math.floor(nextDistance / ROAD_GEOMETRY.bridgePillarSpacing)
}

function bridgeLayers() {
  const softShadows: BridgePrimitive[] = []
  const coreShadows: BridgePrimitive[] = []
  const pillars: BridgePrimitive[] = []
  const sideFaces: BridgePrimitive[] = []
  const decks: BridgePrimitive[] = []
  const markings: BridgePrimitive[] = []
  const walls: BridgePrimitive[] = []
  const deckCells = new Map<string, BridgePolygonPrimitive[]>()
  return { softShadows, coreShadows, pillars, sideFaces, decks, markings, walls, deckCells }
}

type BridgeLayers = ReturnType<typeof bridgeLayers>
type ShadowProjector = (point: Vector2, road: RoadSurfaceSample, scale?: number) => ReturnType<typeof projectSunShadowOntoLocalGround>

function sampleSection(
  path: TrackGeometry['path'], index: number, current: RoadRibbonSample, next: RoadRibbonSample,
  roads: NonNullable<ReturnType<typeof bridgeSectionRoads>>,
) {
  const { nextIndex, jump, endsAtJumpLip, currentRoad, nextRoad, currentHeight, nextHeight, rampApproach } = roads
  // Wheel contact exactly on a lip belongs to the landing road. Draw the
  // raised side using the actual segment endpoints, even at a reverse lip.
  const currentRoadAt = (position: Vector2) => jump
    ? path.roadSurface.atSegmentEnd(nextIndex, position, -1) : path.roadSurface.at(index, position)
  const nextRoadAt = (position: Vector2) => endsAtJumpLip
    ? path.roadSurface.atSegmentEnd(index, position) : path.roadSurface.at(nextIndex, position)

  const currentLeftRoad = currentRoadAt(current.edgeLeft)
  const currentRightRoad = currentRoadAt(current.edgeRight)
  const nextLeftRoad = nextRoadAt(next.edgeLeft)
  const nextRightRoad = nextRoadAt(next.edgeRight)
  const currentDistance = current.center.distance
  const nextDistance = next.center.distance >= currentDistance ? next.center.distance : path.totalLength
  const blend = roadSurfaceBlends(path).get(index)
  return {
    current, next, currentRoad, nextRoad, currentHeight, nextHeight, jump, rampApproach,
    currentLeftRoad, currentRightRoad, nextLeftRoad, nextRightRoad, currentDistance, nextDistance, index, blend,
  }
}

type BridgeSection = NonNullable<ReturnType<typeof sampleSection>>

function* appendSoftShadow(section: BridgeSection, projectShadow: ShadowProjector, softShadows: BridgePrimitive[]) {
  const { current, next, currentRoad, nextRoad, currentLeftRoad, nextLeftRoad, nextRightRoad, currentRightRoad } = section
  const softCurrentLeft = projectShadow(
    current.edgeLeft,
    currentLeftRoad,
    WORLD_LIGHTING.penumbraScale,
  )
  const softNextLeft = projectShadow(
    next.edgeLeft,
    nextLeftRoad,
    WORLD_LIGHTING.penumbraScale,
  )
  yield
  const softNextRight = projectShadow(
    next.edgeRight,
    nextRightRoad,
    WORLD_LIGHTING.penumbraScale,
  )
  const softCurrentRight = projectShadow(
    current.edgeRight,
    currentRightRoad,
    WORLD_LIGHTING.penumbraScale,
  )
  const softClearance = Math.max(
    softCurrentLeft.clearance,
    softNextLeft.clearance,
    softNextRight.clearance,
    softCurrentRight.clearance,
  )
  softShadows.push({
    kind: 'shadow-soft',
    jump: section.jump,
    ...elevationBase(
      current.surface,
      currentRoad.height,
      softCurrentLeft.terrainHeight,
      shadowDistance(
        softClearance,
        WORLD_LIGHTING.penumbraScale,
      ),
    ),
    polygon: [
      softCurrentLeft.point,
      softNextLeft.point,
      softNextRight.point,
      softCurrentRight.point,
    ],
    deckHeights: [currentRoad.height, nextRoad.height],
    terrainHeights: [
      softCurrentLeft.terrainHeight,
      softNextLeft.terrainHeight,
    ],
  })
  yield
}

function* appendCoreShadow(section: BridgeSection, projectShadow: ShadowProjector, coreShadows: BridgePrimitive[]) {
  const { current, next, currentRoad, nextRoad, currentLeftRoad, nextLeftRoad, nextRightRoad, currentRightRoad } = section
  const currentLeftShadow = projectShadow(current.edgeLeft, currentLeftRoad)
  const nextLeftShadow = projectShadow(next.edgeLeft, nextLeftRoad)
  yield
  const nextRightShadow = projectShadow(next.edgeRight, nextRightRoad)
  const currentRightShadow = projectShadow(current.edgeRight, currentRightRoad)
  const coreClearance = Math.max(
    currentLeftShadow.clearance,
    nextLeftShadow.clearance,
    nextRightShadow.clearance,
    currentRightShadow.clearance,
  )
  coreShadows.push({
    kind: 'shadow-core',
    jump: section.jump,
    ...elevationBase(
      current.surface,
      currentRoad.height,
      currentLeftShadow.terrainHeight,
      shadowDistance(coreClearance),
    ),
    polygon: [
      currentLeftShadow.point,
      nextLeftShadow.point,
      nextRightShadow.point,
      currentRightShadow.point,
    ],
    deckHeights: [currentRoad.height, nextRoad.height],
    terrainHeights: [
      currentLeftShadow.terrainHeight,
      nextLeftShadow.terrainHeight,
    ],
  })
  return { currentLeftShadow, nextLeftShadow, nextRightShadow, currentRightShadow }
}

type CoreShadow = ReturnType<typeof appendCoreShadow> extends Generator<void, infer Result> ? Result : never

// A jump has a thin deck edge. Only its translucent shadow reaches the
// ground projection, which can be several car lengths away on a hillside.
const JUMP_EDGE_SCALE = 0.12
const BRIDGE_FASCIA_DEPTH = 16
const PIER_SHOULDER_INSET = 1
const BRIDGE_ABUTMENT_HEIGHT = WORLD_ELEVATION.levelHeight * 0.70
const JUMP_MARKING_DEPTH = 36
const DECK_STRIPE_INTERVAL = 3

function shadowFallsOnLeft({ current, next }: BridgeSection): boolean {
  const sun = WORLD_LIGHTING.sunShadowDirection
  return (current.center.y - next.center.y) * sun.x + (next.center.x - current.center.x) * sun.y > 0
}

function fasciaPoint(point: Vector2, ground: Vector2): Vector2 {
  const dx = ground.x - point.x
  const dy = ground.y - point.y
  const scale = BRIDGE_FASCIA_DEPTH / Math.max(BRIDGE_FASCIA_DEPTH, Math.hypot(dx, dy))
  return { x: point.x + dx * scale, y: point.y + dy * scale }
}

function appendSideFaces(section: BridgeSection, shadows: CoreShadow, sideFaces: BridgePrimitive[]): void {
  const { current, next, jump, rampApproach, currentLeftRoad, nextLeftRoad, currentRightRoad, nextRightRoad } = section
  const { currentLeftShadow, nextLeftShadow, nextRightShadow, currentRightShadow } = shadows
  const shadowOnLeft = shadowFallsOnLeft(section)
  // All side-face attributes must come from the same sun-facing side.
  const selectShadowSide = <T>(left: T, right: T): T => shadowOnLeft ? left : right
  const currentEdge = selectShadowSide(current.edgeLeft, current.edgeRight)
  const nextEdge = selectShadowSide(next.edgeLeft, next.edgeRight)
  const raisedRim = !rampApproach && !jump
  const currentFace = raisedRim ? bridgeRimPoint(selectShadowSide(current.left, current.right), currentEdge) : currentEdge
  const nextFace = raisedRim ? bridgeRimPoint(selectShadowSide(next.left, next.right), nextEdge) : nextEdge
  const currentFaceRoad = selectShadowSide(currentLeftRoad, currentRightRoad)
  const nextFaceRoad = selectShadowSide(nextLeftRoad, nextRightRoad)
  const currentFaceGround = selectShadowSide(currentLeftShadow, currentRightShadow)
  const nextFaceGround = selectShadowSide(nextLeftShadow, nextRightShadow)
  const edgePoint = (point: Vector2, road: RoadSurfaceSample, shadow: CoreShadow['currentLeftShadow']) =>
    jump ? projectSunShadow(point, road.structureHeight, JUMP_EDGE_SCALE) : fasciaPoint(point, projectSunShadow(point, shadow.clearance))
  const projectedDistance = jump
    ? shadowDistance(Math.max(section.currentHeight, section.nextHeight), JUMP_EDGE_SCALE)
    : Math.min(BRIDGE_FASCIA_DEPTH, shadowDistance(Math.max(currentFaceGround.clearance, nextFaceGround.clearance)))
  sideFaces.push({
    kind: 'side-face',
    jump,
    rampApproach,
    ...elevationBase(
      current.surface,
      currentFaceRoad.height,
      currentFaceGround.terrainHeight,
      projectedDistance,
    ),
    polygon: [
      currentFace,
      nextFace,
      edgePoint(nextFace, nextFaceRoad, nextFaceGround),
      edgePoint(currentFace, currentFaceRoad, currentFaceGround),
    ],
    deckHeights: [currentFaceRoad.height, nextFaceRoad.height],
    terrainHeights: [
      currentFaceGround.terrainHeight,
      nextFaceGround.terrainHeight,
    ],
  })
}

// Include the full painted footprint in tile and culling bounds. Order the
// leading edge left-to-right as seen by a driver approaching the takeoff.
function appendJumpMarkings({ path, ribbon }: TrackGeometry, markings: BridgePrimitive[]): void {
  for (const lip of path.roadSurface.jumpLips) {
    const edge = ribbon[lip.afterIndex]
    const incoming = ribbon[lip.beforeIndex]
    if (!edge || !incoming) continue
    const left = lip.direction === 1 ? edge.edgeRight : edge.edgeLeft
    const right = lip.direction === 1 ? edge.edgeLeft : edge.edgeRight
    const depth = Math.min(JUMP_MARKING_DEPTH, lip.length)
    const behind = (point: Vector2) => ({ x: point.x - depth * lip.tangent.x, y: point.y - depth * lip.tangent.y })
    const ground = lip.height - WORLD_ELEVATION.levelHeight
    markings.push({
      kind: 'jump-lip',
      ...elevationBase(incoming.surface, lip.height, ground, 0),
      polygon: [left, right, behind(right), behind(left)],
      deckHeights: [lip.height, lip.height],
      terrainHeights: [ground, ground],
    })
  }
}

function appendDeck(section: BridgeSection, { decks, deckCells }: BridgeLayers, shadowMode: TrackShadowMode): void {
  const { current, next, currentRoad, nextRoad, rampApproach, nextDistance } = section
  const deck: BridgePolygonPrimitive = {
    kind: 'edge',
    rampApproach,
    ...elevationBase(
      current.surface,
      currentRoad.height,
      currentRoad.terrainHeight,
      0,
    ),
    polygon: [
      current.edgeLeft,
      next.edgeLeft,
      next.edgeRight,
      current.edgeRight,
    ],
    deckHeights: [currentRoad.height, nextRoad.height],
    terrainHeights: [
      currentRoad.terrainHeight,
      nextRoad.terrainHeight,
    ],
  }
  if (shadowMode === 'terrain' && !rampApproach) indexBridgeDeck(deckCells, deck)
  decks.push(
    deck,
    {
      kind: 'surface',
      jump: section.jump,
      roadQuad: {
        ...(section.blend ? { blend: section.blend } : {}),
        surface: current.surface, grade: (currentRoad.grade + nextRoad.grade) / 2, from: current.center,
        to: nextDistance === next.center.distance ? next.center : { ...next.center, distance: nextDistance },
        edge: deck.polygon, road: [current.left, next.left, next.right, current.right],
      },
      rampApproach,
      ...elevationBase(
        current.surface,
        currentRoad.height,
        currentRoad.terrainHeight,
        0,
      ),
      polygon: [
        current.left,
        next.left,
        next.right,
        current.right,
      ],
      deckHeights: [currentRoad.height, nextRoad.height],
      terrainHeights: [
        currentRoad.terrainHeight,
        nextRoad.terrainHeight,
      ],
    },
  )
}

function hasDeckStripe(section: BridgeSection, path: TrackGeometry['path']): boolean {
  if (section.index % DECK_STRIPE_INTERVAL !== 0) return false
  if (!section.jump) return true
  const lip = path.roadSurface.jumpLips.find(item => item.runId === section.currentRoad.structureRunId)
  if (!lip) return true
  const nearest = lip.direction === 1 ? (section.index + 1) % path.points.length : section.index
  return distanceFromJumpLip(path, nearest, lip) > JUMP_MARKING_DEPTH
}

function appendBridgeDetails(section: BridgeSection, { markings, walls, pillars }: BridgeLayers,
  receivers: BridgeSupportReceivers): void {
  const { path } = receivers
  const { current, next, currentRoad, currentDistance, nextDistance, rampApproach, jump } = section
  if (hasDeckStripe(section, path)) {
    markings.push({
      kind: 'marking',
      rampApproach,
      ...elevationBase(
        current.surface,
        currentRoad.height,
        currentRoad.terrainHeight,
        0,
      ),
      start: current.center,
      end: next.center,
    })
  }
  if (!rampApproach && !jump) {
    walls.push(
      {
        kind: 'wall',
        ...elevationBase(
          current.surface,
          currentRoad.height,
          currentRoad.terrainHeight,
          0,
        ),
        start: bridgeRailTrimPoint(current.left, current.edgeLeft),
        end: bridgeRailTrimPoint(next.left, next.edgeLeft),
        distanceSpan: [currentDistance, nextDistance],
      },
      {
        kind: 'wall',
        ...elevationBase(
          current.surface,
          currentRoad.height,
          currentRoad.terrainHeight,
          0,
        ),
        start: bridgeRailTrimPoint(current.right, current.edgeRight),
        end: bridgeRailTrimPoint(next.right, next.edgeRight),
        distanceSpan: [currentDistance, nextDistance],
      },
    )
  }
  appendSupports(section, receivers, pillars)
}

function intersectsLowerCrossing(start: Vector2, foot: Vector2, path: TrackGeometry['path']): boolean {
  return path.crossings.some(crossing => {
    if (crossing.upperSegment === null) return false
    const { position } = crossing
    if (Math.hypot(foot.x - position.x, foot.y - position.y) > crossing.bridgeHalfLength + ROAD_GEOMETRY.edgeWidth) return false
    const tangent = crossing.firstSegment === crossing.upperSegment ? crossing.secondTangent : crossing.firstTangent
    const across = (point: Vector2) => (point.x - position.x) * tangent.y - (point.y - position.y) * tangent.x
    const from = across(start), to = across(foot)
    const clearance = ROAD_GEOMETRY.edgeWidth / 2 + BRIDGE_PIER_FOOT_RADIUS
    return Math.min(from, to) < clearance && Math.max(from, to) > -clearance
  })
}

type LowerRoadMask = (start: Vector2, end: Vector2) => boolean

const GROUND_ROAD_CLEARANCE = 2
const SUPPORT_ROAD_MARGIN = ROAD_GEOMETRY.edgeWidth / 2 + BRIDGE_PIER_FOOT_RADIUS + 3

function distanceToSupport(point: Vector2, start: Vector2, end: Vector2): number {
  const dx = end.x - start.x, dy = end.y - start.y
  const span = dx * dx + dy * dy
  const t = span > 0 ? clamp(((point.x - start.x) * dx + (point.y - start.y) * dy) / span, 0, 1) : 0
  return Math.hypot(point.x - start.x - dx * t, point.y - start.y - dy * t)
}

function intersectsGroundRoad(cells: ReadonlyMap<string, readonly Vector2[]>, start: Vector2, end: Vector2): boolean {
  const margin = SUPPORT_ROAD_MARGIN
  const left = deckCell(Math.min(start.x, end.x) - margin), right = deckCell(Math.max(start.x, end.x) + margin)
  const top = deckCell(Math.min(start.y, end.y) - margin), bottom = deckCell(Math.max(start.y, end.y) + margin)
  for (let x = left; x <= right; x++) {
    for (let y = top; y <= bottom; y++) {
      const points = cells.get(`${x}:${y}`)
      if (points?.some(point => distanceToSupport(point, start, end) <= margin)) return true
    }
  }
  return false
}

function* prepareLowerRoadMask(path: TrackGeometry['path']): Generator<void, LowerRoadMask, void> {
  const cells = new Map<string, Vector2[]>()
  if (!path.points.some(point => point.structure === 'overpass')) return () => false
  for (const [index, point] of path.points.entries()) {
    if (index % 64 === 0) yield
    if (point.structure !== 'surface' || path.roadSurface.at(index).structureHeight > GROUND_ROAD_CLEARANCE) continue
    const key = `${deckCell(point.x)}:${deckCell(point.y)}`
    const cell = cells.get(key)
    if (cell) cell.push(point)
    else cells.set(key, [point])
  }
  return (start, foot) => intersectsGroundRoad(cells, start, foot) || intersectsLowerCrossing(start, foot, path)
}

interface BridgeSupportReceivers {
  readonly path: TrackGeometry['path']
  readonly projectShadow: ShadowProjector
  readonly roadBlocked: LowerRoadMask
}

interface SupportAnchor {
  readonly top: Vector2
  readonly road: RoadSurfaceSample
  readonly surface: SurfaceId
}

function supportAnchor(section: BridgeSection, atNext: boolean, onLeft: boolean): SupportAnchor {
  const sample = atNext ? section.next : section.current
  const lane = onLeft ? sample.left : sample.right
  const outer = onLeft ? sample.edgeLeft : sample.edgeRight
  const edgeRoad = atNext
    ? (onLeft ? section.nextLeftRoad : section.nextRightRoad)
    : (onLeft ? section.currentLeftRoad : section.currentRightRoad)
  return { top: bridgeRimPoint(lane, outer, PIER_SHOULDER_INSET), road: edgeRoad, surface: sample.surface }
}

function supportTouchesWater(path: TrackGeometry['path'], top: Vector2, foot: Vector2): boolean {
  const dx = foot.x - top.x, dy = foot.y - top.y
  const radius = BRIDGE_PIER_FOOT_RADIUS
  const scale = radius / (Math.hypot(dx, dy) || 1)
  const terrain = path.terrainSurface
  return [foot, { x: foot.x - dy * scale, y: foot.y + dx * scale }, { x: foot.x + dy * scale, y: foot.y - dx * scale }]
    .some(point => terrain.materialAt(point) === 'water')
}

function placeSupport(
  kind: 'pillar' | 'abutment', anchor: SupportAnchor, receivers: BridgeSupportReceivers, pillars: BridgePrimitive[],
): void {
  const { top, road, surface } = anchor
  const foot = receivers.projectShadow(top, road)
  if (foot.clearance <= 0 || supportTouchesWater(receivers.path, top, foot.point) || receivers.roadBlocked(top, foot.point)) return
  pillars.push({
    kind,
    ...elevationBase(surface, road.height, foot.terrainHeight, shadowDistance(foot.clearance)),
    start: top,
    end: foot.point,
  })
}

function appendSupports(section: BridgeSection, receivers: BridgeSupportReceivers, pillars: BridgePrimitive[]): void {
  const { current, currentHeight, nextHeight, currentDistance, nextDistance, currentRoad, jump } = section
  if (jump) return
  const onLeft = shadowFallsOnLeft(section)
  const reachesAbutment = currentHeight >= BRIDGE_ABUTMENT_HEIGHT
  const nextReachesAbutment = nextHeight >= BRIDGE_ABUTMENT_HEIGHT
  if (reachesAbutment !== nextReachesAbutment) {
    // Build shoulders only at the two transitions into the supported deck.
    // Each visible footing is independently checked against its receiver.
    placeSupport('abutment', supportAnchor(section, nextReachesAbutment, onLeft), receivers, pillars)
    placeSupport('abutment', supportAnchor(section, nextReachesAbutment, !onLeft), receivers, pillars)
    return
  }
  if (!shouldRenderBridgePillar(currentHeight, nextHeight, currentDistance, nextDistance)) return
  const centerFoot = receivers.projectShadow(current.center, currentRoad)
  if (receivers.path.terrainSurface.materialAt(centerFoot.point) === 'water') return
  placeSupport('pillar', supportAnchor(section, false, onLeft), receivers, pillars)
}

/** Builds the same presentation as the synchronous renderer one section at a time. */
export function* prepareBridgePresentation(
  geometry: TrackGeometry,
  shadowMode: TrackShadowMode = 'terrain',
): Generator<void, readonly BridgePrimitive[], void> {
  const cache = presentationCaches[shadowMode]
  const cached = cache.get(geometry)
  if (cached) return cached
  const layers = bridgeLayers()
  const { path, ribbon } = geometry
  const count = path.closed ? ribbon.length : ribbon.length - 1
  const projectShadow = (point: Vector2, road: RoadSurfaceSample, scale = 1) =>
    shadowMode === 'local-ground'
      ? projectSunShadowOntoLocalGround(point, road.height, road.terrainHeight, scale)
      : projectSunShadowOntoTerrain(point, road.height, path.terrainSurface, scale)

  const receivers = { path, projectShadow, roadBlocked: yield* prepareLowerRoadMask(path) }
  for (let index = 0; index < count; index += 1) {
    if (index % 64 === 0) yield
    const current = ribbon[index]
    const next = ribbon[(index + 1) % ribbon.length]
    if (!current || !next) continue
    const roads = bridgeSectionRoads(path, index)
    if (!roads) continue
    yield
    const sample = sampleSection(path, index, current, next, roads)
    yield* appendSoftShadow(sample, projectShadow, layers.softShadows)
    const shadows = yield* appendCoreShadow(sample, projectShadow, layers.coreShadows)
    appendSideFaces(sample, shadows, layers.sideFaces)
    appendDeck(sample, layers, shadowMode)
    appendBridgeDetails(sample, layers, receivers)
  }
  const { softShadows, coreShadows, pillars, sideFaces, decks, markings, walls, deckCells } = layers
  appendJumpMarkings(geometry, markings)
  const presentation = [
    ...softShadows,
    ...coreShadows,
    ...pillars,
    ...sideFaces,
    ...decks,
    ...markings,
    ...walls,
  ]
  return publishBridgePresentation(geometry, shadowMode, presentation, deckCells)
}

function publishBridgePresentation(
  geometry: TrackGeometry, shadowMode: TrackShadowMode,
  presentation: readonly BridgePrimitive[], deckCells: ReadonlyMap<string, BridgePolygonPrimitive[]>,
): readonly BridgePrimitive[] {
  const cache = presentationCaches[shadowMode]
  const completed = cache.get(geometry)
  if (completed) return completed
  cache.set(geometry, presentation)
  if (shadowMode === 'terrain') {
    deckOcclusionCache.set(geometry, (position) =>
      deckCells.get(`${deckCell(position.x)}:${deckCell(position.y)}`)?.some((deck) =>
        containsDeckPoint(deck.polygon, position) && position.z < deckHeightAt(deck, position) - 2,
      ) ?? false,
    )
  }
  return presentation
}

function paint(graphics: Phaser.GameObjects.Graphics, commands: readonly BridgePaintCommand[]): void {
  for (const command of commands) {
    if (command.kind === 'fill') {
      graphics.fillStyle(command.color, command.alpha)
      const [a, b, c, d] = command.polygon
      graphics.beginPath()
      graphics.moveTo(a.x, a.y)
      graphics.lineTo(b.x, b.y)
      graphics.lineTo(c.x, c.y)
      graphics.lineTo(d.x, d.y)
      graphics.closePath()
      graphics.fillPath()
    } else {
      graphics.lineStyle(command.width, command.color, command.alpha)
      graphics.lineBetween(command.start.x, command.start.y, command.end.x, command.end.y)
    }
  }
}

export function renderBridgeUnderlay(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night = false,
  { shadowMode = 'terrain', environment = 'grass', presentation = buildBridgePresentation(geometry, shadowMode) }: {
    shadowMode?: TrackShadowMode | undefined
    environment?: TrackEnvironmentId | undefined
    presentation?: (readonly BridgePrimitive[]) | undefined
  } = {},
): void {
  for (const primitive of presentation) {
    if (isUnderlayPrimitive(primitive)) {
      paint(graphics, bridgePaintCommands(primitive, environment, night))
    }
  }
}

function isUnderlayPrimitive({ kind }: BridgePrimitive): boolean {
  return kind === 'shadow-core' || kind === 'shadow-soft' || kind === 'pillar' || kind === 'abutment'
}

function isDeckPrimitive(primitive: BridgePrimitive): boolean {
  return primitive.kind !== 'wall' && !isUnderlayPrimitive(primitive)
}

export function renderBridgeDeck(
  deckGraphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  { shadowMode = 'terrain', rampApproachGraphics = deckGraphics, environment = 'grass', presentation = buildBridgePresentation(geometry, shadowMode) }: {
    shadowMode?: TrackShadowMode | undefined
    rampApproachGraphics?: Phaser.GameObjects.Graphics | undefined
    environment?: TrackEnvironmentId | undefined
    presentation?: (readonly BridgePrimitive[]) | undefined
  } = {},
): void {
  const loopLength = geometry.path.closed ? geometry.path.totalLength : undefined
  for (const primitive of presentation) {
    if (!isDeckPrimitive(primitive)) continue
    const graphics = primitive.rampApproach ? rampApproachGraphics : deckGraphics
    paint(graphics, bridgePaintCommands(primitive, environment, night, false, loopLength))
  }
}

export function renderBridgeSideWalls(
  graphics: Phaser.GameObjects.Graphics,
  geometry: TrackGeometry,
  night: boolean,
  { shadowMode = 'terrain', environment = 'grass', presentation = buildBridgePresentation(geometry, shadowMode) }: {
    shadowMode?: TrackShadowMode | undefined
    environment?: TrackEnvironmentId | undefined
    presentation?: (readonly BridgePrimitive[]) | undefined
  } = {},
): void {
  for (const primitive of presentation) {
    if (primitive.kind === 'wall') paint(graphics, bridgePaintCommands(primitive, environment, night))
  }
}
