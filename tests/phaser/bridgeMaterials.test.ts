import { describe, expect, it } from 'vitest'
import { ROAD_GEOMETRY } from '@/domain/config'
import { EMPTY_TERRAIN } from '@/domain/terrain/terrainField'
import { buildTrackGeometry } from '@/domain/track/trackGeometry'
import { bridgeRenderPasses, buildBridgePresentation, chunkBridgePrimitives, type BridgePolygonPrimitive } from '@/phaser/rendering/bridgeRenderer'
import { BRIDGE_THEMES, bridgeJointFractions, bridgePaintCommands, bridgeRimPolygons } from '@/presentation/environments/bridgeMaterials'
import { roadColorsForEnvironment } from '@/presentation/environments/roadMaterials'
import { buildRoadRibbonQuads } from '@/presentation/environments/roadRibbonQuads'
import { bridgeBitmapPrimitives, bridgeRimBitmapTransform, roadBitmapTransform } from '@/presentation/environments/meadowBitmapTiles'
import { BRIDGE_APPROACH_BITMAP_DEPTH, BRIDGE_DECK_BITMAP_DEPTH } from '@/phaser/rendering/meadowBitmapRenderer'
import { WORLD_RENDER_DEPTH } from '@/phaser/rendering/renderLayers'

const TRACK_ENVIRONMENT_IDS = ['grass', 'desert', 'cityscape', 'kids-room'] as const

const geometry = buildTrackGeometry({
  routeKind: 'point-to-point',
  points: [
    { x: -300, y: 0, surface: 'street' },
    { x: 0, y: 0, surface: 'street', structure: 'overpass' },
    { x: 600, y: 0, surface: 'street' },
    { x: 900, y: 0, surface: 'street' },
  ],
  terrain: EMPTY_TERRAIN,
})

describe('environment bridge artwork', () => {
  it('chunks bridge primitives in painter order with bounds covering every item', () => {
    const primitives = buildBridgePresentation(geometry)
    const batches = chunkBridgePrimitives(primitives, 7)
    expect(batches.flatMap(batch => batch.items)).toEqual(primitives)
    for (const batch of batches) {
      for (const primitive of batch.items) {
        const points = 'polygon' in primitive ? primitive.polygon : [primitive.start, primitive.end]
        for (const point of points) {
          expect(point.x).toBeGreaterThanOrEqual(batch.bounds.left)
          expect(point.x).toBeLessThanOrEqual(batch.bounds.right)
          expect(point.y).toBeGreaterThanOrEqual(batch.bounds.top)
          expect(point.y).toBeLessThanOrEqual(batch.bounds.bottom)
        }
      }
    }
  })

  it('assigns each primitive once and keeps underlay before ramp and deck passes', () => {
    const primitives = buildBridgePresentation(geometry)
    const passes = bridgeRenderPasses(primitives)
    const rendered = [...passes.underlay, ...passes.rampApproach, ...passes.deck, ...passes.walls]
    expect(new Set(rendered).size).toBe(primitives.length)
    for (const pass of [passes.underlay, passes.rampApproach, passes.deck, passes.walls]) {
      expect(pass.map(item => primitives.indexOf(item))).toEqual(pass.map(item => primitives.indexOf(item)).sort((a, b) => a - b))
    }
    expect(passes.underlay.every(item => item.kind === 'shadow-soft' || item.kind === 'shadow-core' || item.kind === 'pillar' || item.kind === 'abutment')).toBe(true)
    expect(passes.rampApproach.length).toBeGreaterThan(0)
    expect(passes.rampApproach.every(item => item.rampApproach === true)).toBe(true)
    expect(passes.deck.every(item => item.kind !== 'wall' && item.kind !== 'pillar' && item.kind !== 'abutment' && item.kind !== 'shadow-soft' && item.kind !== 'shadow-core' && !item.rampApproach)).toBe(true)
    expect(passes.walls.every(item => item.kind === 'wall')).toBe(true)
  })

  it('uses exact canonical road quads and texture phases for elevated surfaces', () => {
    const road = buildRoadRibbonQuads(geometry.path, geometry.ribbon)
    const surfaces = buildBridgePresentation(geometry).filter(
      (p): p is BridgePolygonPrimitive => p.kind === 'surface',
    )
    expect(surfaces.length).toBeGreaterThan(0)
    for (const surface of surfaces) {
      const quad = surface.roadQuad
      if (!quad) throw new Error('Expected bridge road quad')
      const original = road.find(p => p.from.distance === quad.from.distance)
      if (!original) throw new Error('Expected canonical road quad')
      expect(quad).toEqual(original)
      expect(roadBitmapTransform(quad, 96, 48, 3)).toEqual(roadBitmapTransform(original, 96, 48, 3))
    }
  })

  it('confines the repeating bridge sheet to chunky rims outside the canonical road', () => {
    const deck = bridgeRenderPasses(buildBridgePresentation(geometry)).deck
    const primitive = deck.find(p => p.kind === 'surface' && !p.rampApproach && !p.jump)
    if (!primitive || !('polygon' in primitive) || !primitive.roadQuad) throw new Error('Expected raised bridge surface')
    const quad = primitive.roadQuad
    const [a, b, c, d] = quad.road
    const [left, right] = bridgeRimPolygons(quad)
    if (!left || !right) throw new Error('Expected two bridge rims')
    expect(left.slice(0, 2)).toEqual([a, b])
    expect(right.slice(0, 2)).toEqual([d, c])
    expect(left[3].y - a.y).toBeCloseTo(12)
    expect(d.y - right[3].y).toBeCloseTo(12)
    const [e, f, g, h] = quad.edge
    expect(bridgeRimPolygons(quad, false)).toEqual([[a, b, f, e], [d, c, g, h]])

    // Source x follows the road, independently of the raster tile origin.
    const transform = bridgeRimBitmapTransform(quad, 96, 256)
    expect(transform).toMatchObject({ a: 96 / 256, b: 0, d: 48 / 256 })
    expect(transform?.e).toBeCloseTo(quad.from.x - quad.from.distance % 96)

    const bitmapTrim = bridgePaintCommands(primitive, 'grass', false, true)
    expect(bitmapTrim).toMatchObject([
      { kind: 'line', start: a, end: b },
      { kind: 'line', start: d, end: c },
    ])
  })

  it.each([false, true])('continues the shoulder color through both sides of the bridge approach, night=%s', night => {
    const ramp = bridgeRenderPasses(buildBridgePresentation(geometry)).rampApproach.find(p => p.kind === 'surface')
    if (!ramp || !('polygon' in ramp) || !ramp.roadQuad) throw new Error('Expected bridge approach')
    const colors = roadColorsForEnvironment(ramp.surface, 'cityscape')
    const color = Number.parseInt((night ? colors.nightEdge : colors.edge).slice(1), 16)
    const paint = bridgePaintCommands(ramp, 'cityscape', night, true)
    expect(paint).toHaveLength(2)
    expect(bridgePaintCommands(ramp, 'cityscape', night).slice(-2)).toEqual(paint)
    for (const [index, stripe] of paint.entries()) {
      if (stripe.kind !== 'line') throw new Error('Expected a longitudinal shoulder line')
      const side = index === 0 ? 1 : -1
      expect(stripe.color).toBe(color)
      expect(stripe.start.x).toBeCloseTo(ramp.roadQuad.from.x)
      expect(stripe.end.x).toBeCloseTo(ramp.roadQuad.to.x)
      expect(side * stripe.start.y - stripe.width / 2).toBeGreaterThan(ROAD_GEOMETRY.surfaceWidth / 2)
      expect(side * stripe.end.y + stripe.width / 2).toBeLessThan(ROAD_GEOMETRY.edgeWidth / 2)
    }
  })

  it('separates ramp overlays from the elevated deck without changing vehicle depths', () => {
    const primitives = buildBridgePresentation(geometry)
    const approach = bridgeBitmapPrimitives(primitives, true)
    const deck = bridgeBitmapPrimitives(primitives, false)
    expect(approach.some(p => p.kind === 'surface')).toBe(true)
    expect(deck.some(p => p.kind === 'surface')).toBe(true)
    expect(deck.some(p => p.kind === 'wall')).toBe(true)
    expect(approach.every(p => p.rampApproach && p.kind !== 'wall')).toBe(true)
    expect(deck.every(p => !p.rampApproach)).toBe(true)
    expect(BRIDGE_APPROACH_BITMAP_DEPTH).toBeGreaterThan(WORLD_RENDER_DEPTH.structureUnderlay)
    expect(BRIDGE_APPROACH_BITMAP_DEPTH).toBeLessThan(WORLD_RENDER_DEPTH.lowerVehicle)
    expect(BRIDGE_DECK_BITMAP_DEPTH).toBeGreaterThan(WORLD_RENDER_DEPTH.structureDeck)
    expect(BRIDGE_DECK_BITMAP_DEPTH).toBeLessThan(WORLD_RENDER_DEPTH.structureWall)
  })

  it.each([false, true])('preserves surface colors and distinct rails with night=%s', night => {
    const primitive = buildBridgePresentation(geometry).find(p => p.kind === 'surface')
    const wall = buildBridgePresentation(geometry).find(p => p.kind === 'wall')
    if (!primitive || !wall) throw new Error('Expected bridge presentation')
    const rails = new Set<number>()
    for (const env of TRACK_ENVIRONMENT_IDS) {
      for (const surface of ['street', 'dirt', 'ice'] as const) {
        const p = { ...primitive, surface }
        const road = roadColorsForEnvironment(surface, env)
        const expected = Number.parseInt((night ? road.nightRoad : road.road).slice(1), 16)
        expect(bridgePaintCommands(p, env, night)[0]).toMatchObject({ kind: 'fill', color: expected })
        expect(bridgePaintCommands(p, env, night, true).every(c => c.kind === 'line')).toBe(true)
      }
      const first = bridgePaintCommands(wall, env, night)[0]
      expect(first).toMatchObject({ kind: 'line', color: BRIDGE_THEMES[env][night ? 'night' : 'day'].rail })
      if (!first) throw new Error('Expected rail color')
      rails.add(first.color)
    }
    expect(rails.size).toBe(4)
  })

  it('places joints once at a shared sample boundary, not once per road quad', () => {
    expect(bridgeJointFractions(0, 96, 96)).toEqual([1])
    expect(bridgeJointFractions(96, 100, 96)).toEqual([])
    expect(bridgeJointFractions(90, 102, 96)).toEqual([0.5])
    expect(bridgeJointFractions(100, 100, 96)).toEqual([])
  })
})

describe('bridge material relief', () => {
  it('keeps a gap under raised fascia and lets the pier foot reach receiving ground', () => {
    const { deck, underlay } = bridgeRenderPasses(buildBridgePresentation(geometry))
    const fascias = deck.filter(face => face.kind === 'side-face' && !face.rampApproach)
    const piers = underlay.filter(support => support.kind === 'pillar')
    expect(fascias.length).toBeGreaterThan(0)
    expect(piers.length).toBeGreaterThan(0)
    const minPierDepth = Math.min(...piers.map(support => support.projectedDistance))
    for (const fascia of fascias) {
      expect(fascia.projectedDistance).toBeLessThan(minPierDepth / 2)
    }
    for (const support of piers) {
      expect(support.terrainHeight).toBe(0)
      const commands = TRACK_ENVIRONMENT_IDS.map(environment => bridgePaintCommands(support, environment, false))
      expect(new Set(commands.map(paint => paint[1]?.color)).size).toBe(TRACK_ENVIRONMENT_IDS.length)
    }
  })

  it.each([false, true])('keeps pier footings clear of the lower deck when reversed=%s', reversed => {
    const crossing = buildTrackGeometry({
      points: [
        { x: -480, y: 0, surface: 'street', curve: 'corner' },
        { x: -320, y: 0, surface: 'street', structure: 'overpass', curve: 'corner' },
        { x: 320, y: 0, surface: 'street', curve: 'corner' },
        { x: 480, y: 0, surface: 'street', curve: 'corner' },
        { x: 480, y: 400, surface: 'street', curve: 'corner' },
        { x: -40, y: 400, surface: 'street', curve: 'corner' },
        { x: -40, y: -400, surface: 'street', curve: 'corner' },
        { x: -480, y: -400, surface: 'street', curve: 'corner' },
        { x: -480, y: 0, surface: 'street', curve: 'corner' },
      ],
      terrain: EMPTY_TERRAIN,
      start: { ratio: 0.3, reversed },
    })
    expect(crossing.path.crossings).toHaveLength(1)
    const piers = bridgeRenderPasses(buildBridgePresentation(crossing)).underlay.filter(support => support.kind === 'pillar')
    expect(piers.length).toBeGreaterThan(2)
    for (const pier of piers) {
      if (!('end' in pier)) throw new Error('Expected pier footing')
      const from = pier.start.x + 40, to = pier.end.x + 40
      expect(Math.sign(from)).toBe(Math.sign(to))
      expect(Math.min(Math.abs(from), Math.abs(to))).toBeGreaterThan(ROAD_GEOMETRY.edgeWidth / 2)
    }
    // A pier would occupy this specific crossing without a lower-road check.
    expect(piers.some(p => 'end' in p && Math.abs(p.end.x + 40) < 60)).toBe(false)
  })

  it('anchors both ends and skips footing spans beside a parallel ground road', () => {
    const abutments = bridgeRenderPasses(buildBridgePresentation(geometry)).underlay.filter(p => p.kind === 'abutment')
    expect(abutments.some(p => 'start' in p && p.start.x < 300)).toBe(true)
    expect(abutments.some(p => 'start' in p && p.start.x > 300)).toBe(true)
    const parallel = buildTrackGeometry({
      routeKind: 'point-to-point',
      terrain: EMPTY_TERRAIN,
      points: [
        { x: -480, y: 0, surface: 'street', curve: 'corner' },
        { x: -320, y: 0, surface: 'street', structure: 'overpass', curve: 'corner' },
        { x: 320, y: 0, surface: 'street', curve: 'corner' },
        { x: 480, y: 0, surface: 'street', curve: 'corner' },
        { x: 480, y: 84, surface: 'street', curve: 'corner' },
        { x: -480, y: 84, surface: 'street', curve: 'corner' },
      ],
    })
    expect(parallel.path.crossings).toHaveLength(0)
    const supports = bridgeRenderPasses(buildBridgePresentation(parallel)).underlay
      .filter(p => p.kind === 'pillar' || p.kind === 'abutment')
    expect(supports.length).toBeGreaterThan(0)
    for (const p of supports) {
      if (!('start' in p)) throw new Error('Expected support geometry')
      expect(p.kind).toBe('abutment')
      expect(p.start.y).toBeLessThan(0)
    }
  })

  it('adds only bounded, translucent fascia bevels within the canonical side face', () => {
    const face = buildBridgePresentation(geometry).find(p => p.kind === 'side-face')
    if (!face || !('polygon' in face)) throw new Error('Expected side face')
    const commands = bridgePaintCommands(face, 'cityscape', false)
    expect(commands[0]).toMatchObject({ kind: 'fill', polygon: face.polygon })
    expect(commands).toHaveLength(5)
    const [a, b, c, d] = face.polygon
    const along = (p: { x: number; y: number }, from: { x: number; y: number }, to: { x: number; y: number }) => {
      const dx = to.x - from.x, dy = to.y - from.y
      const len = dx * dx + dy * dy
      return len > 0 ? ((p.x - from.x) * dx + (p.y - from.y) * dy) / len : 0
    }
    for (const command of commands.slice(1)) {
      if (command.kind !== 'fill') throw new Error('Expected fascia band')
      expect(command.alpha).toBeLessThan(1)
      for (const [point, from, to] of [[command.polygon[0], a, d], [command.polygon[1], b, c], [command.polygon[2], b, c], [command.polygon[3], a, d]] as const) {
        expect(along(point, from, to)).toBeGreaterThanOrEqual(-1e-8)
        expect(along(point, from, to)).toBeLessThanOrEqual(1 + 1e-8)
      }
    }
  })
})
