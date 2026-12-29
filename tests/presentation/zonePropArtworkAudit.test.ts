import { describe, expect, it } from 'vitest'
import { bedroomZoneCell, sceneryAtlasCell } from '@/presentation/environments/sceneryBitmapArt'
import { allZonePropArtworkConflicts, auditZonePropArtwork, manualArtworkAt } from '../../qa/visual/zonePropArtworkAudit'

const MANUAL_CELLS = ['tree-autumn-2', 'grass-shrub-2', 'grass-wildflowers', 'kids-blocks', 'kids-dinosaur-3', 'kids-crayons'] as const

describe('zone and manual prop artwork ownership', () => {
  it('identifies every manual alias by its resolved sheet and cell', () => {
    for (const frame of MANUAL_CELLS) expect(manualArtworkAt(sceneryAtlasCell(frame))).toBe(frame)
    expect(manualArtworkAt(bedroomZoneCell('kids-teddy', 1))).toBeUndefined()
    expect(manualArtworkAt(bedroomZoneCell('kids-bricks', 1))).toBeUndefined()
  })

  it('reports a concrete manual atlas cell bound to a different zone feature', () => {
    const resolveArtwork = (feature: string) => feature === 'shrub' ? [sceneryAtlasCell('grass-shrub-2')] : []
    expect(auditZonePropArtwork('grass', resolveArtwork).conflicts).toContainEqual({
      environment: 'grass', zone: 'forest', feature: 'shrub', manualArtwork: 'grass-shrub-2',
    })
  })

  it('blocks all shared artwork across the complete environment catalogs', () => {
    expect(allZonePropArtworkConflicts()).toEqual([])
    for (const environment of ['grass', 'desert', 'cityscape', 'kids-room'] as const) {
      expect(auditZonePropArtwork(environment).conflicts).toEqual([])
    }
  })
})
