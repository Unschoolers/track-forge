import type { Vector2 } from '@/domain/model'
import { zoneCoversPlayer } from './sceneryCover'
import { isRaised, reliefAtlas } from '@/presentation/environments/reliefAtlas'
import { ReliefGeometry } from './reliefGeometry'
import { isRoomLandmark } from '@/presentation/environments/kidsRoom/landmarks'
import { packRoomTiles, type PlannedTile } from './roomTilePages'
import { prepareRoom, type RoomLayers } from './roomLayers'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { hasMeadowLayer, meadowAtlas } from '@/presentation/environments/meadow/meadowAtlas'
import { hasMeadowFlier } from '@/presentation/environments/meadow/meadowPanels'
import { MeadowGeometry } from './meadowGeometry'
import { ProjectedScenery } from './projectedScenery'
import { hasCityLayer } from '@/presentation/environments/cityscape/cityRelief'
import { type CityLayers, prepareCityLayers } from './cityLayers'
import { towerAtlas } from '@/presentation/environments/cityscape/towerAtlas'
import { DowntownTowers } from './downtownTowers'
import { isOutpost } from '@/presentation/environments/desert/catalog'
import { outpostFocus, outpostMotion } from '@/presentation/environments/desert/outpostLighting'
import { ZONE_WORLD_LIMIT, zoneCellKey } from '@/domain/track/sceneryZones'
import type { GroundViewport, WorldBounds } from '@/presentation/environments/groundTexture'
import { createArtCanvas } from '@/presentation/environments/meadowBitmapArt'
import { drawMarqueeBulbs } from '@/presentation/environments/desert/lights'
import { drawZoneArt } from '@/presentation/environments/zoneArt'
import { ANIMATION_FRAME_MS, ZONE_ANIMATION_FRAMES } from '@/presentation/environments/zoneMotion'
import type { ZoneItem } from '@/presentation/environments/zonePlacement'
import type { PreparedSceneryZones } from '@/presentation/environments/zonePresentation'
import { zoneSpriteRotation } from '@/presentation/environments/zoneStamps'
import { sameZoneWindow, ZONE_CHUNK_SIZE, zoneChunkWindow, zoneItemWindow, zoneStampBounds } from '@/presentation/environments/zoneViewBounds'
import { DockCranes } from './dockCranes'
import type { ZoneCamera, ZoneScene, ZoneSprite } from './zoneRenderTypes'
import { terrainChunkVisible } from './raceTerrainChunks'
import { raceBoundsVisibility } from './raceTileVisibility'
import { packMotionSheet } from './zoneMotionAtlas'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { ZoneRaceCoverage } from './sceneryZoneRaceCoverage'
import {
  bakeZoneChunk, chooseZoneChunkDivisor, planRaceZoneDivisors, planZoneChunks, tileKeys,
  type ZoneChunk, type ZoneMotion, ZONE_CHUNK_GUTTER,
} from './sceneryZoneRendererChunks'

const RELIEF_ELEVATION = .0625
const MEADOW_ELEVATION = { base: .29, flight: .36, order: .025 }
// Give overlapping crowns a stable order after leaving the resident window.
function meadowDepth(item: ZoneItem): number {
  return (hasMeadowFlier(item) ? MEADOW_ELEVATION.flight : MEADOW_ELEVATION.base) + item.y / ZONE_WORLD_LIMIT * MEADOW_ELEVATION.order
}
const ANIMATION_SIZE = 160
const ANIMATION_ART_SPAN = 108
const NORMALIZED_ART_SIZE = 100
const FULL_POSE = { x: 0, y: 0, span: ANIMATION_ART_SPAN }
function poseFocus(item: ZoneItem) {
  return isOutpost(item.feature) ? outpostFocus(item.feature, item.variant) : FULL_POSE
}
const ANIMATION_PADDING = 2
const ANIMATION_STRIDE = ANIMATION_SIZE + ANIMATION_PADDING
const ATLAS_COLUMNS = 6
const CHUNK_FRAME = 'zone'
const MOTION_DEPTH_OFFSET = 0.125
const UPPER_FRAME = 'overhead'
const MOTION_DEPTH_BASE = WORLD_RENDER_DEPTH.tallScenery + MOTION_DEPTH_OFFSET
const HALF = 0.5
let nextRenderer = 0

interface ChunkImage {
  readonly parts?: readonly ChunkImage[]
  readonly frame?: string
  readonly page?: { remaining: number }
  readonly key: string
  readonly signature: string
  readonly bounds: WorldBounds
  readonly layers: ZoneChunk['layers']
  readonly items: readonly ZoneItem[]
  image?: ZoneSprite
  upper?: ZoneSprite
}

interface AnimatedImage {
  readonly x: number
  readonly y: number
  readonly bounds: WorldBounds
  readonly image: ZoneSprite
  readonly item: ZoneItem
  frame: number
}

function poseItem({ feature }: ZoneItem, night: boolean): boolean {
  return feature === 'crowd' || (night && (feature === 'casino' || isOutpost(feature)))
}

function motionKey(item: ZoneItem, frame: number): string {
  return `${item.feature}:${item.variant}:${frame}`
}

function frameAt(phase: number, tick: number): number {
  return (Math.floor(phase * ZONE_ANIMATION_FRAMES) + tick) % ZONE_ANIMATION_FRAMES
}

// Nine cropped light poses fit a slot. The entire Desert catalog fits
// on one 972 × 1620 sheet, including the full-size crowds and resorts.
const MINI_COLUMNS = 3
const MINI_CAPACITY = MINI_COLUMNS * MINI_COLUMNS
const MINI_STRIDE = ANIMATION_STRIDE / MINI_COLUMNS

function animationCell(slot: number, pose?: number) {
  const left = slot % ATLAS_COLUMNS * ANIMATION_STRIDE
  const top = Math.floor(slot / ATLAS_COLUMNS) * ANIMATION_STRIDE
  if (pose === undefined) return { x: left, y: top, size: ANIMATION_SIZE }
  return {
    x: left + pose % MINI_COLUMNS * MINI_STRIDE,
    y: top + Math.floor(pose / MINI_COLUMNS) * MINI_STRIDE,
    size: MINI_STRIDE - ANIMATION_PADDING,
  }
}

function paintPose(ctx: CanvasRenderingContext2D, item: ZoneItem, frame: number, night: boolean) {
  if (isOutpost(item.feature)) outpostMotion(ctx, item.feature, item.variant, frame)
  else if (item.feature === 'casino') drawMarqueeBulbs(ctx, item.variant, frame)
  else drawZoneArt(ctx, { feature: 'crowd', variant: item.variant, ...(item.rally && { rally: true }) }, frame, night)
}

function* zoneAnimationAtlas(scene: ZoneScene, key: string, items: readonly ZoneItem[], night: boolean) {
  const variants = new Map(items.map(item => [motionKey(item, 0), item]))
  let full = 0
  for (const item of variants.values()) if (!isOutpost(item.feature)) full += ZONE_ANIMATION_FRAMES
  const slots = full + Math.ceil((variants.size * ZONE_ANIMATION_FRAMES - full) / MINI_CAPACITY)
  const { canvas, context } = createArtCanvas(Math.min(slots, ATLAS_COLUMNS) * ANIMATION_STRIDE, Math.ceil(slots / ATLAS_COLUMNS) * ANIMATION_STRIDE)
  const frames = []
  let slot = 0, mini = 0
  for (const item of variants.values()) {
    const focus = poseFocus(item)
    for (let frame = 0; frame < ZONE_ANIMATION_FRAMES; frame += 1) {
      const cell = focus === FULL_POSE ? animationCell(slot++) :
        animationCell(full + Math.floor(mini / MINI_CAPACITY), mini++ % MINI_CAPACITY)
      const { size, x, y } = cell
      const scale = size / focus.span
      context.setTransform(scale, 0, 0, scale, x + size * HALF - focus.x * scale, y + size * HALF - focus.y * scale)
      paintPose(context, item, frame, night)
      frames.push({ key: motionKey(item, frame), feature: item.feature, ...cell })
      yield
    }
  }
  const packed = packMotionSheet(canvas, frames)
  const texture = scene.textures.create(key, packed.canvas)
  if (!texture) throw new Error('Could not register scenery zone animation atlas')
  for (const { key: name, size, x, y, width, height, left, top } of packed.frames) {
    const frame = texture.add(name, 0, x, y, width, height)
    if (!frame) {
      scene.textures.remove(key)
      throw new Error(`Could not register scenery zone frame ${name}`)
    }
    if (width !== size || height !== size) frame.setTrim(size, size, left, top, width, height)
  }
}

function animatedBase(item: ZoneItem, motion: ZoneMotion): boolean {
  if (motion.projectRoom) return isRoomLandmark(item.feature)
  if (motion.projectMeadow) return hasMeadowLayer(item)
  return (motion.enabled && !!item.crane) || (motion.projectLandmarks && (item.feature === 'downtown-block' || hasCityLayer(item) || isRaised(item)))
}

function chunkSignature(chunk: ZoneChunk, divisor: number, night: boolean, motion: ZoneMotion): string {
  const animated = (motion.projectRoom && !!chunk.scene) || chunk.items.some(item => animatedBase(item, motion))
  return `${chunk.layers}:${animated}:${night}:${divisor}:${chunk.scene?.signature ?? ''}:${JSON.stringify(chunk.items)}`
}

function cameraViewport(camera: ZoneCamera): GroundViewport {
  const { scrollX, scrollY, width, height, zoom } = camera
  const rotation = 'rotation' in camera && typeof camera.rotation === 'number' ? camera.rotation : 0
  return { centerX: scrollX + width * HALF, centerY: scrollY + height * HALF, width, height, zoom, rotation }
}

function motionTiles(items: readonly ZoneItem[]): Map<string, ZoneItem[]> {
  const tiles = new Map<string, ZoneItem[]>()
  for (const item of items) {
    const id = zoneCellKey(Math.floor(item.x / ZONE_CHUNK_SIZE), Math.floor(item.y / ZONE_CHUNK_SIZE))
    const tile = tiles.get(id)
    if (tile) tile.push(item)
    else tiles.set(id, [item])
  }
  return tiles
}

export class SceneryZoneRenderer {
  private readonly prefix = `scenery-zone-${++nextRenderer}`
  private readonly chunks = new Map<string, ChunkImage>()
  private activeChunks = new Set<ChunkImage>()
  private readonly spareChunks: ZoneSprite[] = []
  private readonly animations = new Map<ZoneItem, AnimatedImage>()
  private motionByTile = new Map<string, ZoneItem[]>()
  private cranes: DockCranes | undefined
  private relief: ProjectedScenery | undefined
  private room: RoomLayers | undefined
  private meadow: ProjectedScenery | undefined
  private cityLayers: CityLayers | undefined
  private towers: DowntownTowers | undefined
  private motion: ZoneMotion = { enabled: false, projectLandmarks: false, projectMeadow: false, projectRoom: false }
  private animationTexture: string | undefined
  private source: readonly ZoneItem[] | Pick<PreparedSceneryZones, 'itemsIn' | 'scenes'> | undefined
  private coverage: ZoneRaceCoverage | undefined
  private night = false
  private tick = -1
  private renderedWindow: WorldBounds | undefined

  constructor(private readonly scene: ZoneScene, private readonly environment?: TrackEnvironmentId) {}

  /** The race and its wet material share one resolved layout, including preview handoff. */
  get raceItems(): readonly ZoneItem[] | undefined {
    return this.source && !('itemsIn' in this.source) ? this.source : undefined
  }

  /** Bake every race tile before the countdown so driving only binds ready artwork. */
  render(items: readonly ZoneItem[], night: boolean, animate: boolean, coverage?: ZoneRaceCoverage): void {
    for (const _step of this.prepare(items, night, animate, coverage)) { /* Finish before countdown. */ }
  }

  *prepare(items: readonly ZoneItem[], night: boolean, animate: boolean, coverage?: ZoneRaceCoverage, scenes?: PreparedSceneryZones['scenes']) {
    if (this.source === items && this.night === night && this.motion.enabled === animate && this.coverage === coverage) return
    this.source = undefined
    this.night = night
    this.renderedWindow = undefined
    this.setMotion(animate)
    const moving = animate ? items.filter(item => this.moves(item)) : []
    const staticItems = moving.length && !this.motion.projectMeadow ? items.filter(item => item.feature !== 'crowd') : items
    const allowedTiles = coverage?.restrictToRoute ? coverage.distanceByTile : undefined
    const chunks = planZoneChunks(staticItems, undefined, allowedTiles, scenes, this.motion)
    yield* this.renderChunks(chunks, !coverage, coverage)
    this.coverage = coverage
    this.clearAnimations()
    yield* this.prepareMotion(moving, scenes)
    this.source = items
  }

  private *prepareMotion(moving: readonly ZoneItem[], scenes?: PreparedSceneryZones['scenes']) {
    if (this.motion.projectRoom) {
      const actions = scenes?.actions?.(this.coverage?.placementWindow) ?? []
      if (actions.length || moving.length) {
        this.motionByTile = motionTiles(moving)
        this.room = yield* prepareRoom(this.scene, `${this.prefix}:room`, moving, actions, this.night)
      }
    } else if (moving.length) yield* this.prepareAnimations(moving)
  }

  /** Editor changes bake only intersecting tiles. A pan does not rethink the full track. */
  renderPlacement(source: Pick<PreparedSceneryZones, 'itemsIn' | 'scenes'>, night: boolean, window: WorldBounds): void {
    const tiles = zoneChunkWindow(window)
    if (this.source === source && this.night === night && sameZoneWindow(this.renderedWindow, tiles)) return
    if (this.motion.enabled) {
      this.clearAnimations()
      this.motion = { enabled: false, projectLandmarks: false, projectMeadow: false, projectRoom: false }
    }
    const items = source.itemsIn(zoneItemWindow(tiles))
    this.night = night
    for (const _step of this.renderChunks(planZoneChunks(items, tiles, undefined, source.scenes), false)) { /* Editor updates are synchronous. */ }
    this.bindChunks(new Set(this.chunks.values()))
    this.source = source
    this.renderedWindow = tiles
  }

  update(elapsedMs: number): void {
    if (!this.motion.enabled || !Number.isFinite(elapsedMs)) return
    const exclusive = this.room?.layer ?? this.meadow
    if (exclusive) {
      exclusive.update(Math.max(0, elapsedMs))
      return
    }
    this.relief?.update(elapsedMs)
    this.cityLayers?.update()
    this.towers?.update(elapsedMs)
    this.cranes?.update(elapsedMs)
    this.updatePoses(elapsedMs)
  }

  private updatePoses(elapsedMs: number): void {
    const tick = Math.floor(Math.max(0, elapsedMs) / ANIMATION_FRAME_MS)
    if (tick === this.tick) return
    this.tick = tick
    if (!this.animations.size) return
    const visible = raceBoundsVisibility(cameraViewport(this.scene.cameras.main))
    for (const sprite of this.animations.values()) {
      if (!visible(sprite.bounds)) continue
      const frame = frameAt(sprite.item.phase, tick)
      if (sprite.frame === frame) continue
      sprite.image.setFrame(motionKey(sprite.item, frame), false, false)
      sprite.frame = frame
    }
  }

  destroy(): void {
    for (const [id, chunk] of this.chunks) this.removeChunk(id, chunk)
    this.activeChunks.clear()
    for (const sprite of this.spareChunks.splice(0)) sprite.destroy()
    this.clearAnimations()
    this.source = undefined
    this.coverage = undefined
    this.renderedWindow = undefined
  }

  /** Placement already indexes every intersected tile, including overhangs. */
  covers(point: Vector2): boolean {
    const key = zoneCellKey(Math.floor(point.x / ZONE_CHUNK_SIZE), Math.floor(point.y / ZONE_CHUNK_SIZE))
    const chunk = this.chunks.get(key)
    return !!chunk && zoneCoversPlayer(point, chunk.items)
  }

  /** Share the race's padded, rotation-aware terrain window. */
  updateWindow(window: WorldBounds): void {
    if (sameZoneWindow(this.renderedWindow, window)) return
    this.bindChunks(this.visibleChunks(window))
    if (this.room) this.room.bind(this.motionsIn(window), tileKeys(zoneChunkWindow(window)))
    else this.bindAnimations(window)
    this.renderedWindow = window
  }

  private visibleChunks(window: WorldBounds): Set<ChunkImage> {
    const visible = new Set<ChunkImage>()
    for (const key of tileKeys(zoneChunkWindow(window))) {
      const chunk = this.chunks.get(key)
      if (!chunk) continue
      if (terrainChunkVisible(chunk.bounds, window)) visible.add(chunk)
      if (!chunk.parts) continue
      for (const part of chunk.parts) {
        if (terrainChunkVisible(part.bounds, window)) visible.add(part)
      }
    }
    return visible
  }

  /** Keep padded chunks bound so a turn can reveal them without any uploads. */
  cullChunks(inView: (bounds: WorldBounds) => boolean): void {
    this.room?.layer.cull(inView)
    this.meadow?.cull(inView)
    this.relief?.cull(inView)
    this.cityLayers?.cull(inView)
    this.towers?.cull(inView)
    this.cranes?.cull(inView)
    this.cullSprites(inView)
  }

  private cullSprites(inView: (bounds: WorldBounds) => boolean): void {
    for (const { image, upper, bounds } of this.activeChunks) {
      if (!image) continue
      const visible = inView(bounds)
      if (image.visible !== visible) image.setVisible(visible)
      if (upper && upper.visible !== visible) upper.setVisible(visible)
    }
    for (const { image, bounds } of this.animations.values()) {
      const visible = inView(bounds)
      if (image.visible !== visible) image.setVisible(visible)
    }
  }

  private bindChunks(visible: Set<ChunkImage>): void {
    for (const chunk of this.activeChunks) {
      if (visible.has(chunk)) continue
      if (!chunk.image) continue
      this.spareChunks.push(chunk.image.setVisible(false))
      delete chunk.image
      if (chunk.upper) {
        this.spareChunks.push(chunk.upper.setVisible(false))
        delete chunk.upper
      }
    }
    for (const chunk of visible) {
      chunk.image ??= this.createChunkImage(chunk, chunk.frame ?? CHUNK_FRAME)
      if (chunk.layers === 'mixed') chunk.upper ??= this.createChunkImage(chunk, UPPER_FRAME)
    }
    this.activeChunks = visible
  }

  private planTiles(plan: ReadonlyMap<string, ZoneChunk>, coverage?: ZoneRaceCoverage) {
    const divisors = coverage ? planRaceZoneDivisors(plan, coverage) : undefined
    const uniformDivisor = divisors ? undefined : chooseZoneChunkDivisor(plan)
    const desired = new Map<string, PlannedTile>()
    for (const [id, chunk] of plan) {
      const divisor = uniformDivisor ?? divisors?.get(id)
      if (divisor !== undefined) desired.set(id, { chunk, divisor, signature: chunkSignature(chunk, divisor, this.night, this.motion) })
    }
    return desired
  }

  private *renderChunks(plan: ReadonlyMap<string, ZoneChunk>, trim: boolean, coverage?: ZoneRaceCoverage) {
    const desired = this.planTiles(plan, coverage)
    for (const [id, chunk] of this.chunks) {
      if (chunk.page || chunk.signature !== desired.get(id)?.signature) this.removeChunk(id, chunk)
    }
    if (this.motion.projectRoom) {
      yield* packRoomTiles(desired, this.motion, this.night, {
        scene: this.scene, prefix: this.prefix, bind: (id, tile) => this.chunks.set(id, tile),
      })
    }
    for (const [id, { chunk, divisor, signature }] of desired) {
      if (this.chunks.has(id)) continue
      this.renderChunk(id, signature, chunk, divisor, trim)
      yield
    }
  }

  private renderChunk(id: string, signature: string, chunk: ZoneChunk, divisor: number, trim: boolean): void {
    const tile = bakeZoneChunk(chunk, divisor, this.night, trim, this.motion)
    if (!tile) return
    const { bounds, canvas } = tile
    const key = `${this.prefix}:${id}`
    const texture = this.scene.textures.create(key, canvas)
    if (!texture) throw new Error(`Could not register scenery zone tile ${id}`)
    const w = bounds.right - bounds.left
    const h = bounds.bottom - bounds.top
    try {
      const width = Math.round(w / divisor), height = Math.round(h / divisor)
      const gutter = ZONE_CHUNK_GUTTER
      if (!texture.add(CHUNK_FRAME, 0, gutter, gutter, width, height) ||
        (chunk.layers === 'mixed' && !texture.add(UPPER_FRAME, 0, gutter, canvas.height - height - gutter, width, height))) {
        throw new Error(`Could not register scenery zone tile frame ${id}`)
      }
      this.chunks.set(id, { key, signature, bounds, layers: chunk.layers, items: chunk.items })
    } catch (error) {
      this.scene.textures.remove(key)
      throw error
    }
  }

  private createChunkImage({ key, bounds, layers }: ChunkImage, frame: string): ZoneSprite {
    const w = bounds.right - bounds.left
    const h = bounds.bottom - bounds.top
    const x = bounds.left + w * HALF
    const y = bounds.top + h * HALF
    const spare = this.spareChunks.pop()
    const image = spare
      ? spare.setTexture(key, frame).setPosition(x, y)
      : this.scene.add.image(x, y, key, frame)
    image.setDepth(frame === UPPER_FRAME || layers === 'tall' ? WORLD_RENDER_DEPTH.tallScenery : WORLD_RENDER_DEPTH.environmentScenery)
    return image.setDisplaySize(w, h).setVisible(true)
  }

  private removeChunk(id: string, chunk: ChunkImage): void {
    this.activeChunks.delete(chunk)
    chunk.image?.destroy()
    chunk.upper?.destroy()
    if (chunk.parts) for (const part of chunk.parts) {
      this.activeChunks.delete(part)
      part.image?.destroy()
    }
    if (!chunk.page || --chunk.page.remaining === 0) this.scene.textures.remove(chunk.key)
    this.chunks.delete(id)
  }

  private setMotion(animate: boolean): void {
    const project = animate && 'gl' in this.scene.renderer
    const projectMeadow = project && this.environment === 'grass'
    const projectRoom = project && this.environment === 'kids-room'
    this.motion = { enabled: animate, projectLandmarks: project && !projectMeadow && !projectRoom, projectMeadow, projectRoom }
  }

  private moves(item: ZoneItem): boolean {
    return animatedBase(item, this.motion) || poseItem(item, this.night)
  }

  private *prepareAnimations(items: readonly ZoneItem[]) {
    this.motionByTile = motionTiles(items)
    if (this.motion.projectMeadow) {
      const sheet = yield* meadowAtlas(items, this.night)
      this.meadow = new ProjectedScenery(this.scene, `${this.prefix}:meadow`, sheet.canvas,
        item => new MeadowGeometry(item, sheet.plan(item)), meadowDepth)
      yield* this.meadow.prepare(items)
      return
    }
    const raised = this.motion.projectLandmarks ? items.filter(isRaised) : []
    if (raised.length) {
      const sheet = yield* reliefAtlas(raised, this.night)
      this.relief = new ProjectedScenery(this.scene, `${this.prefix}:landmarks`, sheet.canvas,
        item => isRaised(item) ? new ReliefGeometry(item, sheet, this.animations.get(item)) : undefined, () => RELIEF_ELEVATION)
      yield* this.relief.prepare(raised.filter(item => !poseItem(item, this.night)))
    }
    const hasCranes = items.some(item => item.crane)
    const towers = items.filter(item => item.feature === 'downtown-block')
    const layers = this.motion.projectLandmarks ? items.filter(hasCityLayer) : []
    const poses = items.filter(item => poseItem(item, this.night))
    if (poses.length) {
      const key = `${this.prefix}:motion`
      yield* zoneAnimationAtlas(this.scene, key, poses, this.night)
      this.animationTexture = key
    }
    if (hasCranes) this.cranes = new DockCranes(this.scene, `${this.prefix}:crane`, this.night)
    if (layers.length) this.cityLayers = yield* prepareCityLayers(this.scene, `${this.prefix}:relief`, layers, this.night)
    if (towers.length) {
      const sheet = yield* towerAtlas(towers, this.night)
      this.towers = new DowntownTowers(this.scene, `${this.prefix}:towers`, sheet, this.night)
      yield* this.towers.prepare(towers)
    }
  }

  private motionsIn(window: WorldBounds): Set<ZoneItem> {
    const wanted = new Set<ZoneItem>()
    for (const id of tileKeys(zoneChunkWindow(zoneItemWindow(window)))) {
      for (const item of this.motionByTile.get(id) ?? []) {
        if (terrainChunkVisible(zoneStampBounds(item), window)) wanted.add(item)
      }
    }
    return wanted
  }

  private bindAnimations(window: WorldBounds): void {
    const key = this.animationTexture
    if (!this.motionByTile.size) return
    const wanted = this.motionsIn(window)
    this.meadow?.bind(wanted)
    this.cityLayers?.bind(wanted)
    this.towers?.bind(wanted)
    this.cranes?.bind(wanted)
    if (key) this.bindPoses(key, wanted)
    this.relief?.bind(wanted)
  }

  private bindPoses(key: string, wanted: ReadonlySet<ZoneItem>): void {
    for (const [item, sprite] of this.animations) {
      if (wanted.has(item)) continue
      sprite.image.destroy()
      this.animations.delete(item)
    }
    for (const item of wanted) {
      if (poseItem(item, this.night) && !this.animations.has(item)) this.animations.set(item, this.createAnimation(key, item))
    }
  }

  private createAnimation(key: string, item: ZoneItem): AnimatedImage {
    const focus = poseFocus(item)
    const size = item.size * (focus.span / NORMALIZED_ART_SIZE)
    const angle = zoneSpriteRotation(item)
    const cos = Math.cos(angle), sin = Math.sin(angle)
    const scale = item.size / NORMALIZED_ART_SIZE
    const x = item.x + (focus.x * cos - focus.y * sin) * scale
    const y = item.y + (focus.x * sin + focus.y * cos) * scale
    const frame = frameAt(item.phase, Math.max(0, this.tick))
    const depth = MOTION_DEPTH_BASE + item.y / ZONE_WORLD_LIMIT * MOTION_DEPTH_OFFSET
    const image = this.scene.add.image(x, y, key, motionKey(item, frame))
      .setDisplaySize(size, size).setRotation(angle).setDepth(depth)
    const radius = size * HALF * (Math.abs(cos) + Math.abs(sin))
    const bounds = { left: x - radius, right: x + radius, top: y - radius, bottom: y + radius }
    return { bounds, image, item, frame, x, y }
  }

  private clearAnimations(): void {
    this.room?.layer.destroy()
    this.room = undefined
    this.meadow?.destroy()
    this.meadow = undefined
    this.relief?.destroy()
    this.relief = undefined
    this.cityLayers?.destroy()
    this.cityLayers = undefined
    this.towers?.destroy()
    this.towers = undefined
    this.cranes?.destroy()
    this.cranes = undefined
    for (const sprite of this.animations.values()) sprite.image.destroy()
    this.animations.clear()
    this.motionByTile.clear()
    if (this.animationTexture) this.scene.textures.remove(this.animationTexture)
    this.animationTexture = undefined
    this.tick = -1
  }
}
