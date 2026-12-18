// @vitest-environment node
import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { TOPPER_COLORS, TOPPER_ICONS, type TopperColor, type TopperIcon } from '@/application/multiplayer/playerIdentity'
import { TOPPER_ATLAS_CELL_SIZE, TOPPER_ATLAS_COLUMNS, TOPPER_ATLAS_ROWS, topperAtlasFrame } from '@/presentation/topperAtlas'

describe('shared topper artwork', () => {
  it('has a distinct row-major frame for every valid identity', () => {
    const icons = Object.keys(TOPPER_ICONS) as TopperIcon[]
    const colors = Object.keys(TOPPER_COLORS) as TopperColor[]
    const frames = colors.flatMap(color => icons.map(icon => topperAtlasFrame({ icon, color })))
    expect(frames).toEqual(Array.from({ length: TOPPER_ATLAS_COLUMNS * TOPPER_ATLAS_ROWS }, (_, i) => i))
    expect(topperAtlasFrame({ icon: 'star', color: 'cyan' })).toBe(0)
    expect(topperAtlasFrame({ icon: 'turbo', color: 'orange' })).toBe(28)
    expect(topperAtlasFrame({ icon: 'overdrive', color: 'gold' })).toBe(65)
  })

  it('matches the renderer frame dimensions and retains transparent artwork', () => {
    const webp = readFileSync(new URL('../../src/assets/ui/toppers/atlas.webp', import.meta.url))
    expect(webp.toString('ascii', 8, 16)).toBe('WEBPVP8X')
    expect(webp.readUInt8(20) & 0x10).toBe(0x10)
    expect(webp.readUIntLE(24, 3) + 1).toBe(TOPPER_ATLAS_CELL_SIZE * TOPPER_ATLAS_COLUMNS)
    expect(webp.readUIntLE(27, 3) + 1).toBe(TOPPER_ATLAS_CELL_SIZE * TOPPER_ATLAS_ROWS)
  })
})
