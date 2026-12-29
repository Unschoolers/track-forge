import { describe, expect, it } from 'vitest'
import { applyEditorCommand, createEditorState, reduceEditor } from '@/domain/editor/editorState'
import { activeSceneryZones, activeTexturePaint } from '@/domain/track/environmentAppearance'
import { isZoneKind, type ZoneCell } from '@/domain/track/sceneryZones'
import { decodeSceneryZones } from '@/domain/track/sceneryZonesCodec'
import { SCENERY_KINDS_BY_ENVIRONMENT } from '@/domain/track/trackEnvironment'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { getTrackEnvironment } from '@/presentation/environments'
import { environmentContract } from '../../qa/visual/environmentContract'

const contracts = Object.keys(SCENERY_KINDS_BY_ENVIRONMENT).map(environmentContract)
const allKinds = new Set(contracts.flatMap(contract => contract.zones))
const meadowCell: ZoneCell = { x: 0, y: 0, kind: 'forest', density: 80, seed: 2 }
const cityCell: ZoneCell = { x: 0, y: 0, kind: 'city-park', density: 70, seed: 4 }
const meadowPaint = [{ x: 0, y: 0, data: 'R'.padEnd(PAINT_SAMPLES, 'A') }]
const cityPaint = [{ x: 0, y: 0, data: 'h'.padEnd(PAINT_SAMPLES, 'A') }]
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

  it('shows only the registered layer and preserves hidden paint and zones through switches and undo', () => {
    const source = {
      texturePaint: meadowPaint,
      sceneryZones: [meadowCell],
      cityscapeAppearance: { texturePaint: cityPaint, sceneryZones: [cityCell] },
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
      if (contract.environment !== 'grass') {
        const restored = reduceEditor(switched, { type: 'undo' })
        expect(restored.environmentId).toBe('grass')
        expect(activeTexturePaint(restored)).toBe(meadowPaint)
        expect(activeSceneryZones(restored)).toBe(source.sceneryZones)
        expect(restored.cityscapeAppearance).toBe(source.cityscapeAppearance)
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
