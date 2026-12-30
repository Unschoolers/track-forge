import { terrainParallax, type TerrainElevation } from './terrainElevation'
import type { TrackGeometry } from '@/domain/track/trackGeometry'
import type { WorldBounds } from '@/presentation/environments/groundTexture'
import type { TrackEnvironmentId } from '@/domain/track/trackEnvironmentId'
import { cliffDrift, roadCuts, type RoadCut, type CutPoint } from '@/presentation/environments/roadCuts'
import { terrainTerraceArt } from '@/presentation/environments/terraceAtlas'
import { TERRACE_SHEET } from '@/presentation/environments/terraceBrush'
import { terrainTerraceSpans, type TerraceSpan } from '@/presentation/environments/terraceRings'
import { TerraceMotion, type TerraceAnchor as Anchor } from './terraceMotion'
import { chunkSpatialItems, type SpatialBatch, terrainChunkVisible } from './raceTerrainChunks'
import { WORLD_RENDER_DEPTH } from './renderLayers'
import type { ZoneScene } from './zoneRenderTypes'

const HALF = .5
// Crest, projection, then the maximum reach of the corresponding cutout.
// Include the entire next segment for a bank crossing a viewport edge.
const PAD = { cut: 140, bank: 70, leaves: 101, flight: 120, lip: 38 }
const RIM_SHARE = .65
const TUFT = { interval: 5, small: 10, large: 14, rate: 1.9, phase: 1.74, reveal: .38, lean: 1.6 }
const CHUNK = 12
const TERRACE_OFFSET = .65
const DEPTH = WORLD_RENDER_DEPTH.terrain + TERRACE_OFFSET
const VERTICES_PER_QUAD = 4
const STRIDE = 4
const PAIR = 8
const ACROSS = 2
const LAST = 3
const PLANT = { size: 16, sway: 3.4, bob: 1.6, pace: 2.8, gust: 4.9, lift: .24 }
const FLIGHT = {
  flutter: 18, pulse: 3.1, full: 11, low: 4, wing: 5.6, tilt: .72, turn: 1.4,
  along: 18, across: 13, curl: 4.25, hover: 2.5, height: 1.38, pace: 1.17,
}
const { width, height, inset, step, details: garden, size: flower, last: insect, strip } = TERRACE_SHEET
const CUT_TOP = 1 - TERRACE_SHEET.outcrop / height
const CUT_BOTTOM = CUT_TOP - strip / height
const GARDEN_TOP = 1 - garden / height
const GARDEN_BOTTOM = GARDEN_TOP - flower / height
let nextTexture = 0

// A pair of consecutive spans shares its anchor. Bind the two sides once,
// including the closing pair, so the growing edge stays on the moving soil.
function bindBanks(spans: TerraceSpan[], elevation: TerrainElevation): void {
  const visited = new Set<Anchor>()
  function bind(a: Anchor) {
    if (visited.has(a)) return
    visited.add(a)
    a.crest = elevation.anchor(a.crestX, a.crestY)
    a.foot = elevation.anchor(a.toeX, a.toeY)
  }
  for (const span of spans) {
    bind(span.a)
    bind(span.b)
  }
}

function anchorPadding({ a, b }: TerraceSpan): number {
  const lip = a.cliff || b.cliff ? PAD.lip : 0
  if (a.flying) return PAD.flight + lip
  return (a.mounted ? PAD.leaves : PAD.bank) + lip
}

// Only the visible prefix is submitted. Reuse the same vertex and paired
// index buffers as the camera turns, including when a whole hill leaves view.
class TerraceMesh {
  readonly vertices: number[] = []
  readonly indices: number[] = []
  parallax = 0
  private cursor = 0
  private readonly tufts: RoadCut[] = []
  private lastCut: CutPoint | undefined
  private previous: Anchor | undefined
  private cameraX = 0
  private cameraY = 0
  private time = 0

  constructor(private readonly night: boolean, private readonly meadow: boolean) {}

  start(x: number, y: number, time: number): void {
    this.cameraX = x
    this.cameraY = y
    this.time = time
    this.cursor = 0
    this.lastCut = undefined
    this.previous = undefined
  }

  private vertex(x: number, y: number, u: number, v: number): void {
    const points = this.vertices
    points[this.cursor++] = x
    points[this.cursor++] = y
    points[this.cursor++] = u
    points[this.cursor++] = v
  }

  private shiftLip(a: Anchor): void {
    if (!a.cliff || !a.crest) return
    const dx = a.crestX - a.toeX, dy = a.crestY - a.toeY
    const span = Math.sqrt(dx * dx + dy * dy)
    const along = ((a.y - this.cameraY) * dx - (a.x - this.cameraX) * dy) / span
    // The summit projection already supplies part of the rim movement.
    const shift = cliffDrift(along, span) * a.cliff * RIM_SHARE / span
    a.crest.x -= dy * shift
    a.crest.y += dx * shift
  }

  private edge(a: Anchor, u: number, top: number): void {
    if (a.crest && a.foot) {
      // Consecutive panels emit the same endpoint twice with different UVs.
      if (a !== this.previous) {
        a.crest.project(this.cameraX, this.cameraY)
        a.foot.project(this.cameraX, this.cameraY)
        this.shiftLip(a)
        this.previous = a
      }
      this.vertex(a.crest.x, a.crest.y, u, 1 - top)
      this.vertex(a.foot.x, a.foot.y, u, 1 - top - strip / height)
      return
    }
    const dx = a.x - this.cameraX, dy = a.y - this.cameraY
    const high = a.lift * this.parallax, low = a.base * this.parallax
    this.vertex(a.crestX + dx * high, a.crestY + dy * high, u, 1 - top)
    this.vertex(a.toeX + dx * low, a.toeY + dy * low, u, 1 - top - strip / height)
  }

  bank({ a, b, left, right, top }: TerraceSpan): void {
    this.edge(a, left, top)
    this.edge(b, right, top)
  }

  private wallPoint(a: CutPoint, u: number): void {
    this.vertex(a.crestX, a.crestY, u, CUT_TOP)
    this.vertex(a.x, a.y, u, CUT_BOTTOM)
  }

  private shadePoint(p: CutPoint): void {
    const u = (TERRACE_SHEET.shade + p.shade * TERRACE_SHEET.range) / width
    this.vertex(p.crestX, p.crestY, u, GARDEN_TOP)
    this.vertex(p.x, p.y, u, GARDEN_BOTTOM)
  }

  private wall(cut: RoadCut): void {
    const { a, b, left, right, index } = cut
    if (this.lastCut !== a) a.project(this.cameraX, this.cameraY)
    b.project(this.cameraX, this.cameraY)
    this.lastCut = b
    if (a.crestX === a.x && a.crestY === a.y && b.crestX === b.x && b.crestY === b.y) return
    this.wallPoint(a, left)
    this.wallPoint(b, right)
    if (!this.night) {
      this.shadePoint(a)
      this.shadePoint(b)
    }
    if (this.meadow && index % TUFT.interval === 0) this.tufts.push(cut)
  }

  private tuft(a: CutPoint, index: number): void {
    const dx = a.crestX - a.x, dy = a.crestY - a.y
    const phase = index * TUFT.phase
    const spread = TUFT.small + (TUFT.large - TUFT.small) * Math.abs(Math.sin(phase))
    const half = Math.min(spread, Math.sqrt(dx * dx + dy * dy) * TUFT.reveal)
    if (half < 1) return
    const sway = Math.sin(phase + this.time * TUFT.rate) * TUFT.lean
    this.sprite(index % insect, a.crestX + sway, a.crestY, half, phase)
  }

  paintWalls(nearbyCuts: SpatialBatch<RoadCut>[], cos: number, sin: number, widthLimit: number, heightLimit: number): void {
    for (const chunk of nearbyCuts) {
      for (const cut of chunk.items) {
        const dx = cut.a.x - this.cameraX, dy = cut.a.y - this.cameraY
        if (Math.abs(dx * cos - dy * sin) <= widthLimit && Math.abs(dx * sin + dy * cos) <= heightLimit) this.wall(cut)
      }
    }
    for (const { a, index } of this.tufts) this.tuft(a, index)
    this.tufts.length = 0
  }

  sprite(frame: number, x: number, y: number, half: number, angle: number): void {
    const w = half * Math.cos(angle), h = half * Math.sin(angle)
    const left = (inset + frame * step) / width, right = left + flower / width
    this.vertex(x - w + h, y - h - w, left, GARDEN_TOP)
    this.vertex(x - w - h, y - h + w, left, GARDEN_BOTTOM)
    this.vertex(x + w + h, y + h - w, right, GARDEN_TOP)
    this.vertex(x + w - h, y + h + w, right, GARDEN_BOTTOM)
  }

  foliage(a: Anchor): void {
    const dx = a.x - this.cameraX, dy = a.y - this.cameraY
    const scale = a.lift * this.parallax
    const reach = PLANT.size * a.reach
    const x = a.crest?.x ?? a.crestX + dx * scale
    const y = a.crest?.y ?? a.crestY + dy * scale
    const wave = Math.sin(this.time * PLANT.pace + a.wind)
    const gust = Math.sin(this.time * PLANT.gust + a.phase)
    const sway = PLANT.sway * wave + PLANT.bob * gust + dx * scale * PLANT.lift
    const rise = PLANT.bob * wave + dy * scale * PLANT.lift
    const w = reach * a.rotX, h = reach * a.rotY
    const left = (inset + a.plant * step) / width, right = left + flower / width
    this.vertex(x - w + h + sway, y - h - w + rise, left, GARDEN_TOP)
    this.vertex(x - w - h, y - h + w, left, GARDEN_BOTTOM)
    this.vertex(x + w + h + sway, y + h - w + rise, right, GARDEN_TOP)
    this.vertex(x + w - h, y + h + w, right, GARDEN_BOTTOM)
  }

  flier(a: Anchor): void {
    const dx = a.x - this.cameraX, dy = a.y - this.cameraY
    const scale = a.lift * this.parallax * (a.crest ? FLIGHT.height - 1 : FLIGHT.height)
    const angle = this.time * FLIGHT.pace + a.phase
    const x = (a.crest?.x ?? a.crestX) + dx * scale + FLIGHT.along * Math.cos(angle) + FLIGHT.curl * Math.sin(angle * FLIGHT.hover)
    const y = (a.crest?.y ?? a.crestY) + dy * scale + FLIGHT.across * Math.sin(angle * FLIGHT.turn) + FLIGHT.hover * Math.cos(angle * FLIGHT.curl)
    const pulse = Math.sin(FLIGHT.pulse * this.time + a.phase)
    const span = this.night ? FLIGHT.full + FLIGHT.low * pulse : FLIGHT.wing
    const flap = this.night ? span : span * (1 + FLIGHT.tilt * Math.sin(this.time * FLIGHT.flutter + a.phase))
    const tilt = this.night ? 0 : FLIGHT.tilt * Math.cos(angle)
    const u = (inset + insect * step) / width, v = u + flower / width
    this.vertex(x - flap + span * tilt, y - span - flap * tilt, u, GARDEN_TOP)
    this.vertex(x - flap - span * tilt, y + span - flap * tilt, u, GARDEN_BOTTOM)
    this.vertex(x + flap + span * tilt, y - span + flap * tilt, v, GARDEN_TOP)
    this.vertex(x + flap - span * tilt, y + span + flap * tilt, v, GARDEN_BOTTOM)
  }

  finish(): boolean {
    const indices = this.indices
    const needed = this.cursor / STRIDE / VERTICES_PER_QUAD * PAIR
    for (let i = indices.length / PAIR * VERTICES_PER_QUAD; indices.length < needed; i += VERTICES_PER_QUAD) {
      indices.push(i, i + 1, i + ACROSS, 0, i + 1, i + ACROSS, i + LAST, 0)
    }
    if (indices.length !== needed) indices.length = needed
    return needed > 0
  }
}

export function createTerrainTerraces(
  scene: ZoneScene, geometry: TrackGeometry, night: boolean, environment: TrackEnvironmentId, elevation?: TerrainElevation,
) {
  const meadow = environment === 'grass'
  const spans = terrainTerraceSpans(geometry.path, environment)
  const cuts = roadCuts(geometry.path, environment)
  if (!spans.length && !cuts.length) return
  if (elevation) bindBanks(spans, elevation)
  const chunks = chunkSpatialItems(spans, span => [span.a, span.b], CHUNK, PAD.flight + PAD.lip)
  const cutChunks = chunkSpatialItems(cuts, cut => [cut.a, cut.b], CHUNK, PAD.cut)
  const nearbyCuts: SpatialBatch<RoadCut>[] = []
  const nearby: SpatialBatch<TerraceSpan>[] = []
  const plants: Anchor[] = [], fliers: Anchor[] = []
  const key = `terrain-terraces:${environment}:${nextTexture++}`
  const canvas = terrainTerraceArt(environment, night)
  const texture = scene.textures.create(key, canvas)
  if (!texture?.add('__BASE', 0, 0, 0, canvas.width, canvas.height)) {
    if (texture) scene.textures.remove(key)
    throw new Error('Missing terrain terrace texture')
  }
  const shape = new TerraceMesh(night, meadow)
  const motion = new TerraceMotion(shape, environment, night)
  const mesh = scene.add.mesh2d(0, 0, key, shape.vertices, shape.indices)
  mesh.indicesOrdered = shape.indices
  mesh.useOrderedIndices = true
  mesh.setDepth(DEPTH)
  mesh.setVisible(false)
  function paintDetails(x: number, y: number, time: number) {
    if (meadow) {
      for (const plant of plants) shape.foliage(plant)
      for (const flier of fliers) shape.flier(flier)
    } else {
      for (const plant of plants) motion.detail(plant, x, y, time)
      for (const flier of fliers) motion.flight(flier, x, y, time)
    }
  }
  return {
    updateWindow(bounds: WorldBounds) {
      nearbyCuts.length = 0
      for (const chunk of cutChunks) if (terrainChunkVisible(chunk.bounds, bounds)) nearbyCuts.push(chunk)
      nearby.length = 0
      for (const chunk of chunks) if (terrainChunkVisible(chunk.bounds, bounds)) nearby.push(chunk)
    },
    render(time: number, angle: number) {
      const camera = scene.cameras.main
      const x = camera.scrollX + camera.width * HALF, y = camera.scrollY + camera.height * HALF
      const cos = Math.cos(angle), sin = Math.sin(angle)
      const hw = camera.width * HALF / camera.zoom, hh = camera.height * HALF / camera.zoom
      shape.parallax = elevation?.parallax ?? terrainParallax(hw, hh)
      shape.start(x, y, time)
      let gardens = 0, wings = 0
      for (const chunk of nearby) {
        for (const span of chunk.items) {
          const { a } = span
          const dx = a.x - x, dy = a.y - y
          const padding = anchorPadding(span)
          if (Math.abs(dx * cos - dy * sin) > hw + padding || Math.abs(dx * sin + dy * cos) > hh + padding) continue
          shape.bank(span)
          if (a.mounted) plants[gardens++] = a
          if (a.flying) fliers[wings++] = a
        }
      }
      shape.paintWalls(nearbyCuts, cos, sin, hw + PAD.cut, hh + PAD.cut)
      plants.length = gardens
      fliers.length = wings
      paintDetails(x, y, time)
      const visible = shape.finish()
      if (mesh.visible !== visible) mesh.setVisible(visible)
    },
    destroy() {
      mesh.destroy()
      scene.textures.remove(key)
    },
  }
}
