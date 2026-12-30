import { terrainElevation } from './terrainElevation'
import { TerrainSurfaceMesh } from './terrainSurfaceMesh'
import { roadsideZones } from '@/presentation/environments/roadsideZones'
import { usesCircuitEdgePaint } from '@/presentation/environments/circuitEdgePaint'
import type { SurfaceWeathering } from '@/domain/race/weather'
import type Phaser from 'phaser'
import { sameZoneCell, type SceneryZones } from '@/domain/track/sceneryZones'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironment'
import { createRaceBitmapLayers, type BakeableBitmapTiles } from '@/presentation/environments/meadowBitmapTiles'
import { GROUND_TILE_SIZE, groundViewportBounds, visibleGroundTiles, type GroundTile, type GroundViewport, type WorldBounds } from '@/presentation/environments/groundTexture'
import { BRIDGE_APPROACH_BITMAP_DEPTH, BRIDGE_DECK_BITMAP_DEPTH, ROAD_BITMAP_DEPTH, type MeadowBitmapRenderer } from './meadowBitmapRenderer'
import { raceTileVisibility } from './raceTileVisibility'
import { WORLD_RENDER_DEPTH } from './renderLayers'

export const RACE_ATLAS_BUDGET = 128 * 1024 * 1024
const PAGE_SIZE = 1024
const PIXEL_BYTES = 4
const MIN_PAGE_BYTES = 36
const GUTTER_SIDES = 2
export const ATLAS_GUTTER = 1
// Two frames per axis, including gutters, on a full page.
export const MAX_RACE_TILE_RESOLUTION = PAGE_SIZE / 2 - GUTTER_SIDES * ATLAS_GUTTER
let nextAtlas = 0

interface AtlasPage {
  readonly count: number
  readonly columns: number
  readonly width: number
  readonly height: number
}

export interface RaceAtlasPlan {
  readonly resolution: number
  readonly stride: number
  readonly pages: readonly AtlasPage[]
  readonly bytes: number
}

function validatePlan(count: number, budget: number, pageSize: number, maxResolution: number): void {
  if (!Number.isSafeInteger(count) || count < 0 || !Number.isSafeInteger(budget) || budget < MIN_PAGE_BYTES) {
    throw new RangeError('Invalid race atlas budget or tile count')
  }
  if (!Number.isSafeInteger(pageSize) || !Number.isSafeInteger(maxResolution)) throw new RangeError('Invalid atlas dimensions')
}

/** Bound actual RGBA page allocation, including edge gutters and the last row.
 * Small tracks can bake close to 2x world resolution; large tracks use the
 * highest uniform resolution that fits. No on-race allocation or eviction. */
export function planRaceAtlas(count: number, budget = RACE_ATLAS_BUDGET,
  { pageSize = PAGE_SIZE, maxResolution = MAX_RACE_TILE_RESOLUTION } = {}): RaceAtlasPlan {
  validatePlan(count, budget, pageSize, maxResolution)
  const start = Math.min(maxResolution, pageSize - GUTTER_SIDES * ATLAS_GUTTER, Math.floor(Math.sqrt(budget / (PIXEL_BYTES * Math.max(1, count)))) - GUTTER_SIDES * ATLAS_GUTTER)
  for (let resolution = start; resolution >= 1; resolution--) {
    const stride = resolution + GUTTER_SIDES * ATLAS_GUTTER
    const columns = Math.floor(pageSize / stride)
    const capacity = columns * columns
    const pages: AtlasPage[] = []
    let bytes = 0
    for (let remaining = count; remaining > 0; remaining -= capacity) {
      const entries = Math.min(remaining, capacity)
      // A partial page needs only enough columns for its actual rows.
      const rows = Math.ceil(entries / columns)
      const usedColumns = Math.ceil(entries / rows)
      const width = usedColumns * stride
      const height = rows * stride
      bytes += width * height * PIXEL_BYTES
      pages.push({ count: entries, columns: usedColumns, width, height })
    }
    if (bytes <= budget) return { resolution, stride, pages, bytes }
  }
  throw new Error('Race artwork exceeds the atlas memory budget')
}

const tileKey = ({ x, y }: Pick<GroundTile, 'x' | 'y'>) => `${x}:${y}`
interface AtlasEntry {
  readonly tile: GroundTile
  readonly source: BakeableBitmapTiles
  readonly layer: number
}
interface AtlasFrame {
  readonly tile: GroundTile
  readonly texture: string
  readonly frame: string
}

/** Duplicate edge texels so linear sampling cannot bleed adjacent atlas frames. */
export function drawAtlasTile(context: CanvasRenderingContext2D, source: HTMLCanvasElement, x: number, y: number, size: number): void {
  const w = source.width, h = source.height
  context.drawImage(source, x, y, size, size)
  context.drawImage(source, 0, 0, w, 1, x, y - 1, size, 1)
  context.drawImage(source, 0, h - 1, w, 1, x, y + size, size, 1)
  context.drawImage(source, 0, 0, 1, h, x - 1, y, 1, size)
  context.drawImage(source, w - 1, 0, 1, h, x + size, y, 1, size)
  context.drawImage(source, 0, 0, 1, 1, x - 1, y - 1, 1, 1)
  context.drawImage(source, w - 1, 0, 1, 1, x + size, y - 1, 1, 1)
  context.drawImage(source, 0, h - 1, 1, 1, x - 1, y + size, 1, 1)
  context.drawImage(source, w - 1, h - 1, 1, 1, x + size, y + size, 1, 1)
}

/** The atlas pages are uniform grids; let Phaser parse the sprite sheet
 * rather than registering every frame manually. Gutters remain outside frames. */
export function registerRaceAtlasFrames(
  textures: Pick<Phaser.Textures.TextureManager, 'addSpriteSheet'>,
  texture: Phaser.Textures.Texture,
  resolution: number,
  count: number,
): void {
  const sheet = textures.addSpriteSheet('', texture, {
    frameWidth: resolution, frameHeight: resolution,
    margin: ATLAS_GUTTER, spacing: GUTTER_SIDES * ATLAS_GUTTER, endFrame: count - 1,
  })
  if (!sheet) throw new Error('Could not register race atlas sprite sheet')
  for (let frame = 0; frame < count; frame++) {
    if (!sheet.has(String(frame))) throw new Error(`Missing race atlas frame ${frame}`)
  }
}

export const RACE_ATLAS_DEPTHS = [ROAD_BITMAP_DEPTH, WORLD_RENDER_DEPTH.terrain + 0.2, BRIDGE_APPROACH_BITMAP_DEPTH, BRIDGE_DECK_BITMAP_DEPTH, WORLD_RENDER_DEPTH.structureWall] as const

/** Same-depth atlas tiles occupy disjoint world cells. Group their texture
 * pages without crossing layer/depth boundaries or changing tile coverage. */
export function groupRaceAtlasFrames<T extends { readonly texture: string }>(frames: T[]): T[] {
  return frames.sort((a, b) => a.texture < b.texture ? -1 : a.texture > b.texture ? 1 : 0)
}

class AtlasLayer {
  readonly frames = new Map<string, AtlasFrame>()
  private readonly images: Phaser.GameObjects.Image[] = []
  private bound: readonly AtlasFrame[] = []
  private visible = 0

  constructor(
    private readonly scene: Phaser.Scene, private readonly depth: number, private readonly wet: boolean,
    readonly relief?: TerrainSurfaceMesh,
  ) {}

  render(inView: (x: number, y: number) => boolean): void {
    this.visible = this.relief?.render(inView) ?? 0
    for (let i = 0; i < this.bound.length; i++) {
      const image = this.images[i]
      if (!image) continue
      const visible = inView(image.x, image.y)
      if (visible !== image.visible) image.setVisible(visible)
      if (visible) this.visible++
    }
  }

  bindWindow(keys: readonly string[], window: WorldBounds): void {
    const frames: AtlasFrame[] = []
    if (keys.length) {
      for (const key of keys) {
        const frame = this.frames.get(key)
        if (frame) frames.push(frame)
      }
    } else {
      // Very wide views use the sparse atlas instead of enumerating an unbounded grid.
      for (const frame of this.frames.values()) {
        const { x, y } = frame.tile
        if (x >= window.left && x <= window.right && y >= window.top && y <= window.bottom) frames.push(frame)
      }
    }
    groupRaceAtlasFrames(frames)
    this.bindImages(this.relief?.bind(frames) ?? frames)
  }

  private bindImages(frames: AtlasFrame[]): void {
    frames.forEach((entry, i) => {
      if (this.bound[i] === entry) return
      const { tile, texture, frame } = entry
      let image = this.images[i]
      if (!image) {
        image = this.scene.add.image(0, 0, texture, frame).setOrigin(0).setDepth(this.depth)
        if (this.wet && (this.depth === BRIDGE_APPROACH_BITMAP_DEPTH || this.depth === BRIDGE_DECK_BITMAP_DEPTH)) {
          image.setTint(0xaabfd0)
        }
        this.images.push(image)
      } else {
        image.setTexture(texture, frame)
      }
      image.setPosition(tile.x * GROUND_TILE_SIZE, tile.y * GROUND_TILE_SIZE)
        .setDisplaySize(GROUND_TILE_SIZE, GROUND_TILE_SIZE)
    })
    for (let i = frames.length; i < this.bound.length; i++) this.images[i]?.setVisible(false)
    this.bound = frames
  }

  coverage(): readonly number[] { return [this.visible, this.visible, this.frames.size] }
  destroy(): void {
    this.relief?.destroy()
    for (const image of this.images) image.destroy()
    this.images.length = 0
    this.bound = []
    this.frames.clear()
  }
}

const MAX_WINDOW_TILES = 768

/** All depths share the same padded tile grid. Visibility still follows every camera pose. */
function bindAtlasWindow(layers: readonly AtlasLayer[], bounds: WorldBounds, previous?: WorldBounds): WorldBounds {
  const left = Math.floor(bounds.left / GROUND_TILE_SIZE)
  const top = Math.floor(bounds.top / GROUND_TILE_SIZE)
  const right = Math.floor(bounds.right / GROUND_TILE_SIZE)
  const bottom = Math.floor(bounds.bottom / GROUND_TILE_SIZE)
  if (previous && previous.left === left && previous.top === top &&
      previous.right === right && previous.bottom === bottom) return previous
  const window = { left, top, right, bottom }
  const keys = visibleGroundTiles(bounds, MAX_WINDOW_TILES).map(tileKey)
  for (const layer of layers) layer.bindWindow(keys, window)
  return window
}

export type RaceAtlasTextureManager = Pick<Phaser.Textures.TextureManager, 'create' | 'addSpriteSheet' | 'remove'>

interface PreparedFrame extends AtlasFrame {
  readonly layer: number
}

interface AtlasJob {
  readonly geometry: TrackGeometry
  readonly night: boolean
  readonly environment: TrackEnvironmentId
  readonly surface: SurfaceWeathering
  roadZones: SceneryZones | undefined
  readonly textures: RaceAtlasTextureManager
  readonly keys: string[]
  readonly frames: PreparedFrame[]
  work: Generator<number, boolean, void> | undefined
  ready: boolean
  available: boolean
  users: number
  retired: boolean
}

// One retained atlas per Phaser texture manager. A replaced atlas is released
// immediately unless a still-live scene is using it.
const atlasJobs = new WeakMap<RaceAtlasTextureManager, AtlasJob>()

function releaseAtlas(job: AtlasJob): void {
  if (!job.retired || job.users > 0) return
  for (const key of job.keys.splice(0)) job.textures.remove(key)
  job.frames.length = 0
  job.work?.return(false)
  job.work = undefined
}

function* bakeAtlas(job: AtlasJob): Generator<number, boolean, void> {
  const { geometry, night, environment, surface, roadZones } = job
  const sources = roadZones
    ? createRaceBitmapLayers(geometry, night, environment, surface, roadZones)
    : createRaceBitmapLayers(geometry, night, environment, surface)
  if (!sources) return false
  const entries: AtlasEntry[] = []
  const ordered = [sources.road, sources.terrain, sources.bridgeApproach, sources.bridgeDeck, sources.bridgeWalls]
  ordered.forEach((source, layer) => {
    if (source) for (const tile of source.all()) entries.push({ tile, source, layer })
  })
  yield* bakeRacePages({
    textures: job.textures, keys: job.keys, entries, plan: planRaceAtlas(entries.length),
    bake: (entry, size) => entry.source.bake(entry.tile, size),
    register: (entry, frame) => job.frames.push({ layer: entry.layer, tile: entry.tile, ...frame }),
  })
  return true
}

export type RacePageFrame = Pick<AtlasFrame, 'texture' | 'frame'>

interface RacePages<T> {
  readonly entries: readonly T[]
  readonly plan: RaceAtlasPlan
  readonly textures: RaceAtlasTextureManager
  readonly keys: string[]
  bake(entry: T, resolution: number): HTMLCanvasElement
  register(entry: T, frame: RacePageFrame): void
}

/** Shared, resumable upload. The owner retains each key before frame
 * registration so even a partially failed page can be released. */
export function* bakeRacePages<T>(job: RacePages<T>): Generator<number, void, void> {
  const { plan, entries } = job
  const total = entries.length + plan.pages.length
  const prefix = `race-atlas-${++nextAtlas}`
  let offset = 0
  let completed = 0
  for (const [pageIndex, page] of plan.pages.entries()) {
    const canvas = document.createElement('canvas')
    canvas.width = page.width
    canvas.height = page.height
    const context = canvas.getContext('2d')
    if (!context) throw new Error('Could not create race atlas canvas')
    context.imageSmoothingQuality = 'high'
    const pageEntries = entries.slice(offset, offset + page.count)
    for (const [i, entry] of pageEntries.entries()) {
      const x = (i % page.columns) * plan.stride + ATLAS_GUTTER
      const y = Math.floor(i / page.columns) * plan.stride + ATLAS_GUTTER
      drawAtlasTile(context, job.bake(entry, plan.resolution), x, y, plan.resolution)
      yield ++completed / total
    }
    const key = `${prefix}:${pageIndex}`
    // Immutable sprite sheets never query pixels. CanvasTexture would read
    // back and retain a redundant RGBA array for every page.
    const texture = job.textures.create(key, canvas)
    if (!texture) throw new Error('Could not register race atlas')
    job.keys.push(key)
    registerRaceAtlasFrames(job.textures, texture, plan.resolution, page.count)
    for (const [i, entry] of pageEntries.entries()) {
      job.register(entry, { texture: key, frame: String(i) })
    }
    offset += page.count
    yield ++completed / total
  }
}

interface RaceAtlasAppearance {
  readonly motion?: boolean | undefined
  readonly surface?: SurfaceWeathering
  readonly roadZones?: SceneryZones | undefined
}

function sameRoadZoneCells(first: SceneryZones | undefined, second: SceneryZones | undefined): boolean {
  if (first === second) return true
  if (!first || !second || first.length !== second.length) return false
  return first.every((cell, index) => {
    const other = second[index]
    return other !== undefined && sameZoneCell(cell, other)
  })
}

// At night rain changes baked pixels only on hills and painted circuit
// edges. Wet ground, road reflections and bridge tint are separate layers.
function sameBakedSurface(job: AtlasJob, surface: SurfaceWeathering): boolean {
  if (job.surface === surface) return true
  if (!job.night || job.surface === 'snow' || surface === 'snow' || usesCircuitEdgePaint(job.environment)) return false
  const terrain = job.geometry.path.terrainSurface
  return !terrain.contours.some(contour => contour.kind === 'hill') &&
    !terrain.visualContours?.some(contour => contour.kind === 'hill') && !terrain.visualLevelTwoContours?.length
}

function atlasJob(textures: RaceAtlasTextureManager, geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, appearance: RaceAtlasAppearance): AtlasJob {
  const surface = appearance.surface ?? 'none'
  const roadZones = roadsideZones(environment, appearance.roadZones)
  const current = atlasJobs.get(textures)
  if (current && current.geometry === geometry && current.night === night && current.environment === environment &&
      sameBakedSurface(current, surface) && sameRoadZoneCells(current.roadZones, roadZones)) {
    // A separate read of the saved circuit can clone the same painted roadside.
    current.roadZones = roadZones
    return current
  }
  if (current) {
    current.retired = true
    releaseAtlas(current)
  }
  const job: AtlasJob = {
    textures, geometry, night, environment, surface, roadZones, keys: [], frames: [],
    ready: false, available: false, users: 0, retired: false,
    work: undefined,
  }
  job.work = bakeAtlas(job)
  atlasJobs.set(textures, job)
  return job
}

/** Advance the same resumable bake from startup, flyover or synchronous race
 * creation. Cancelling the scheduler does not discard completed pages. */
export function* prepareRaceAtlas(textures: RaceAtlasTextureManager, geometry: TrackGeometry, night: boolean,
  environment: TrackEnvironmentId, appearance: RaceAtlasAppearance = {}): Generator<number, void, void> {
  const job = atlasJob(textures, geometry, night, environment, appearance)
  try {
    while (!job.ready && !job.retired) {
      const work = job.work
      if (!work) throw new Error('Missing race atlas bake job')
      const next = work.next()
      if (next.done) {
        job.ready = true
        job.available = next.value
        job.work = undefined
      } else {
        yield next.value
      }
    }
  } catch (error) {
    if (atlasJobs.get(textures) === job) atlasJobs.delete(textures)
    job.retired = true
    releaseAtlas(job)
    throw error
  }
}

/** Race geometry is immutable. The scene owns only its image pools;
 * the bounded preparation slot owns registered texture pages. */
export function createRaceBitmapAtlas(scene: Phaser.Scene, geometry: TrackGeometry, night: boolean,
  environment: TrackEnvironmentId, appearance: RaceAtlasAppearance = {}): MeadowBitmapRenderer | undefined {
  const job = atlasJob(scene.textures, geometry, night, environment, appearance)
  for (const _progress of prepareRaceAtlas(scene.textures, geometry, night, environment, appearance)) { /* finish pending work */ }
  if (!job.available) return undefined
  const elevation = terrainElevation(geometry.path, appearance.surface ?? 'none', !!appearance.motion)
  const layers = RACE_ATLAS_DEPTHS.map(depth => new AtlasLayer(scene, depth, appearance.surface === 'wet',
    elevation && depth === RACE_ATLAS_DEPTHS[1] ? new TerrainSurfaceMesh(scene, depth, elevation) : undefined))
  const bridgeLayer = layers[4]
  if (!bridgeLayer) throw new Error('Missing race atlas bridge layer.')
  for (const frame of job.frames) {
    const layer = layers[frame.layer]
    if (!layer) throw new Error(`Invalid race atlas layer: ${frame.layer}`)
    layer.frames.set(tileKey(frame.tile), frame)
    layer.relief?.register(frame.tile)
  }
  const activeLayers = layers.filter(layer => layer.frames.size > 0)
  let tileWindow: WorldBounds | undefined
  job.users++
  let destroyed = false
  const destroy = () => {
    if (destroyed) return
    destroyed = true
    scene.events.off('shutdown', destroy)
    for (const layer of layers) layer.destroy()
    job.users--
    releaseAtlas(job)
  }
  scene.events.once('shutdown', destroy)
  return {
    elevation,
    render(view: GroundViewport, bounds = groundViewportBounds(view)) {
      if (destroyed) return
      if (elevation) {
        elevation.centerX = view.centerX
        elevation.centerY = view.centerY
      }
      const inView = raceTileVisibility(view, GROUND_TILE_SIZE)
      tileWindow = bindAtlasWindow(activeLayers, bounds, tileWindow)
      for (const layer of activeLayers) layer.render(inView)
    },
    warmVisible() { /* All texture pages are already resident. */ },
    // Preserve the diagnostic's four material groups; bridge walls belong
    // to the deck group even though their rendering depth is independent.
    coverage: () => {
      const counts = layers.slice(0, 4).flatMap(layer => layer.coverage())
      bridgeLayer.coverage().forEach((value, i) => { counts[9 + i] = (counts[9 + i] ?? 0) + value })
      return counts
    },
    destroy,
  }
}
