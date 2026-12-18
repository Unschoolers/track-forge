import { describe, expect, it } from 'vitest'
import { artworkDimensions, importStudioArtwork } from '@/ui/admin/contentStudio/artworkImport'

describe('studio artwork import', () => {
  it('preserves aspect ratio without upscaling or cropping', () => {
    expect(artworkDimensions(4096, 1024)).toEqual({ width: 2048, height: 512 })
    expect(artworkDimensions(600, 300)).toEqual({ width: 600, height: 300 })
    expect(artworkDimensions(1, 4096)).toEqual({ width: 1, height: 2048 })
  })
  it('rejects invalid and unsafe dimensions', () => {
    const cases: readonly (readonly [number, number])[] = [[0, 2], [1.5, 2], [NaN, 2], [5000, 5000]]
    for (const [width, height] of cases) {
      expect(() => artworkDimensions(width, height)).toThrow()
    }
  })
  it('rejects empty, unsupported and oversized files before decoding', async () => {
    await expect(importStudioArtwork(new File([], 'empty.png', { type: 'image/png' }))).rejects.toThrow()
    await expect(importStudioArtwork(new File(['text'], 'art.svg', { type: 'image/svg+xml' }))).rejects.toThrow()
    await expect(importStudioArtwork(new File([new Uint8Array(20 * 1024 * 1024 + 1)], 'large.png', { type: 'image/png' }))).rejects.toThrow()
  })
})
