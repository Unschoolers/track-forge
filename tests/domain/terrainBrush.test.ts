import { describe, expect, it } from 'vitest'
import { terrainBrushKindForMode } from '@/domain/editor/terrainBrush'

describe('terrain brush levels', () => {
  it('maps absolute level selections to absolute paint values', () => {
    expect(terrainBrushKindForMode('level-1')).toBe('hill')
    expect(terrainBrushKindForMode('level-2')).toBe('hill2')
    expect(terrainBrushKindForMode('water')).toBe('water')
    expect(terrainBrushKindForMode('ground')).toBe('ground')
  })

  it('keeps legacy raise and lower snapshots safe', () => {
    expect(terrainBrushKindForMode('raise')).toBe('hill')
    expect(terrainBrushKindForMode('lower')).toBe('ground')
  })
})
