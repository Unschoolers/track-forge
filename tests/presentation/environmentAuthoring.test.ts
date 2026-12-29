import { describe, expect, it } from 'vitest'
import { applyEditorCommand, createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { isZoneKind, type ZoneCell } from '@/domain/track/sceneryZones'
import { decodeSceneryZones } from '@/domain/track/sceneryZonesCodec'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { getTrackEnvironment } from '@/presentation/environments'
import { ZONE_CATALOGS, zoneBrushInfo, zoneDefinition } from '@/presentation/environments/zones'
import { FEATURE_LAYOUTS } from '@/presentation/environments/zones/layouts'
import { environmentContract } from '../../qa/visual/environmentContract'

const contracts = Object.keys(SCENERY_KINDS_BY_ENVIRONMENT).map(environmentContract)
const allKinds = new Set(contracts.flatMap(contract => contract.zones))
const meadowCell: ZoneCell = { x: 0, y: 0, kind: 'forest', density: 80, seed: 2 }
const cityCell: ZoneCell = { x: 0, y: 0, kind: 'city-park', density: 70, seed: 4 }
const desertCell: ZoneCell = { x: 0, y: 0, kind: 'desert-strip', density: 60, seed: 7 }
const kidsCell: ZoneCell = { x: 0, y: 0, kind: 'kids-cozy', density: 70, seed: 9 }
const meadowPaint = [{ x: 0, y: 0, data: 'R'.padEnd(PAINT_SAMPLES, 'A') }]
const cityPaint = [{ x: 0, y: 0, data: 'h'.padEnd(PAINT_SAMPLES, 'A') }]
const desertPaint = [{ x: -1, y: 0, data: 'v'.padEnd(PAINT_SAMPLES, 'A') }]
const kidsPaint = [{ x: 1, y: 0, data: 'R'.padEnd(PAINT_SAMPLES, 'A') }]
const emptyPaint = activeTexturePaint({})
const emptyZones = activeSceneryZones({})

describe('environment authoring contracts', () => {
  it('registers exactly the placeable art and supported editor selections for each theme', () => {
    for (const { environment, props, materials, zones } of contracts) {
      const { scenery } = getTrackEnvironment(environment)
      expect(new Set(Object.keys(scenery))).toEqual(new Set(props))
      expect(materials.map(material => material.id)).toEqual(materials.map((_, index) => index))
      expect(zones.every(isZoneKind)).toBe(true)
    }
  })

  it('pairs each registered zone with its brush, thumbnail, placement rules and window bounds', () => {
    for (const { environment, zones } of contracts) {
      const catalog = ZONE_CATALOGS[environment]
      expect(Object.keys(catalog?.definitions ?? {})).toEqual(zones)
      if (!catalog) continue
      for (const kind of zones) {
        const definition = zoneDefinition(environment, kind)
        const { short, full, hint } = zoneBrushInfo(environment, kind)
        expect(short.trim()).not.toBe('')
        expect(hint).toBe(`${full} · ${definition.guidance}`)
        expect(definition.rules.map(rule => rule.feature)).toContain(definition.thumbnail)
        for (const rule of definition.rules) {
          expect(rule.minSize).toBeGreaterThan(0)
          expect(rule.maxSize).toBeGreaterThanOrEqual(rule.minSize)
          expect(rule.maxSize).toBeLessThanOrEqual(catalog.maxSize)
          const radius = rule.maxSize * (rule.spacing ?? FEATURE_LAYOUTS[rule.feature].spacing)
          expect(radius).toBeLessThanOrEqual(catalog.maxSpacing)
        }
      }
    }
  })

  it('gives the shared spectators zone a distinct brush definition for every environment', () => {
    expect(zoneBrushInfo('grass', 'spectators').full).toBe('Spectators')
    expect(zoneBrushInfo('cityscape', 'spectators').full).toBe('Race Festival')
    expect(zoneBrushInfo('desert', 'spectators').full).toBe('Rally Camp')
    expect(zoneBrushInfo('kids-room', 'spectators').full).toBe('Toy Grandstand')
    expect(zoneDefinition('grass', 'spectators').rules.map(rule => rule.feature)).toEqual(['crowd'])
    expect(zoneDefinition('desert', 'spectators').rules.map(rule => rule.feature)).toEqual(['crowd', 'paddock'])
    expect(zoneDefinition('cityscape', 'spectators').rules.map(rule => rule.feature)).toEqual(['crowd', 'city-festival'])
    expect(zoneDefinition('kids-room', 'spectators').rules.map(rule => rule.feature)).toEqual(['toy-stand', 'kids-teddy', 'kids-dinosaur'])
    expect(() => zoneDefinition('grass', 'city-park')).toThrow('grass/city-park')
  })

  it('shows only the registered layer and preserves hidden paint and zones through switches and undo', () => {
    const source = {
      texturePaint: meadowPaint,
      sceneryZones: [meadowCell],
      cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [cityCell] },
      desertAppearance: { texturePaint: desertPaint, sceneryZones: [desertCell] },
      kidsRoomAppearance: { texturePaint: kidsPaint, sceneryZones: [kidsCell] },
    }
    for (const contract of contracts) {
      const state = createEditorState([], [], undefined, undefined, source)
      const switched = reduceEditor(state, { type: 'set-environment', environmentId: contract.environment })
      const expected = contract.layer === 'root' ? source : contract.layer && source[contract.layer]
      expect(activeTexturePaint(switched)).toBe(expected?.texturePaint ?? emptyPaint)
      expect(activeSceneryZones(switched)).toBe(expected?.sceneryZones ?? emptyZones)
      expect(switched.texturePaint).toBe(source.texturePaint)
      expect(switched.sceneryZones).toBe(source.sceneryZones)
      expect(switched.cityscapeAppearance).toBe(source.cityscapeAppearance)
      expect(switched.desertAppearance).toBe(source.desertAppearance)
      expect(switched.kidsRoomAppearance).toBe(source.kidsRoomAppearance)
      if (contract.environment !== 'grass') {
        const restored = reduceEditor(switched, { type: 'undo' })
        expect(restored.environmentId).toBe('grass')
        expect(activeTexturePaint(restored)).toBe(meadowPaint)
        expect(activeSceneryZones(restored)).toBe(source.sceneryZones)
        expect(restored.cityscapeAppearance).toBe(source.cityscapeAppearance)
        expect(restored.desertAppearance).toBe(source.desertAppearance)
        expect(restored.kidsRoomAppearance).toBe(source.kidsRoomAppearance)
      }
    }
  })

  it('drops zone cells that are not registered for the target environment', () => {
    for (const contract of contracts) {
      for (const kind of allKinds) {
        const decoded = decodeSceneryZones([{ x: 0, y: 0, kind, density: 50, seed: 1 }], contract.environment)
        if (contract.zones.includes(kind)) expect(decoded?.[0]?.kind).toBe(kind)
        else expect(decoded).toBeUndefined()
      }
    }
  })

  it('rejects editor writes for layers unsupported by the active environment', () => {
    for (const contract of contracts) {
      const stray = [...allKinds].find(kind => !contract.zones.includes(kind))
      expect(stray).toBeDefined()
      if (!stray) continue
      const state = createEditorState([], [], undefined, undefined, { environmentId: contract.environment })
      const invalid = applyEditorCommand(state, { type: 'set-scenery-zones', zones: [{ ...meadowCell, kind: stray }] })
      expect(invalid.rejection?.code).toBe('invalid-zones')
    }
  })
})
