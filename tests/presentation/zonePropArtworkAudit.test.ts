import { describe, expect, it } from 'vitest'
import { manualArtworkForZoneFeature } from '@/presentation/environments/zoneStamps'
import { allZonePropArtworkConflicts, auditZonePropArtwork, EXISTING_ZONE_PROP_ARTWORK_DEBT, zonePropConflictKey } from '../../qa/visual/zonePropArtworkAudit'

describe('zone and manual prop artwork ownership', () => {
  it('recognizes manual atlas aliases and independent zone art', () => {
    expect(manualArtworkForZoneFeature('shrub')).toBe('grass-shrub')
    expect(manualArtworkForZoneFeature('flowers')).toBe('grass-wildflowers')
    expect(manualArtworkForZoneFeature('tree')).toBe('tree')
    expect(manualArtworkForZoneFeature('kids-blocks')).toBe('kids-blocks')
    expect(manualArtworkForZoneFeature('kids-dinosaur')).toBe('kids-dinosaur')
    expect(manualArtworkForZoneFeature('kids-crayons')).toBe('kids-crayons')
    // A separate plush atlas is zone-only despite the shared semantic label.
    expect(manualArtworkForZoneFeature('kids-teddy')).toBeUndefined()
    expect(manualArtworkForZoneFeature('kids-bricks')).toBeUndefined()
    expect(manualArtworkForZoneFeature('pine')).toBeUndefined()
    expect(manualArtworkForZoneFeature('old-town-block')).toBeUndefined()
  })

  it('blocks newly shared artwork and requires removing retired exceptions', () => {
    const actual = allZonePropArtworkConflicts().map(zonePropConflictKey).sort()
    expect(actual).toEqual([...EXISTING_ZONE_PROP_ARTWORK_DEBT].sort())
    for (const environment of ['grass', 'desert', 'cityscape', 'kids-room'] as const) {
      expect(auditZonePropArtwork(environment).newConflicts).toEqual([])
    }
  })
})
