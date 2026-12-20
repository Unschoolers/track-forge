// @vitest-environment jsdom
import { expect, it, vi } from 'vitest'
import { createGhostVehicleArtwork } from '@/phaser/rendering/ghostVehicleArtwork'

it('builds an outlined translucent mask from the body once without changing its dimensions', () => {
  const contexts = [0, 1].map(() => ({
    drawImage: vi.fn(), fillRect: vi.fn(), globalCompositeOperation: 'source-over', fillStyle: '',
  }))
  let index = 0
  const getContext = vi.spyOn(HTMLCanvasElement.prototype, 'getContext')
    .mockImplementation(() => contexts[index++] as unknown as CanvasRenderingContext2D)
  try {
    const image = { naturalWidth: 768, naturalHeight: 384 } as HTMLImageElement
    const result = createGhostVehicleArtwork(image)
    expect([result.width, result.height]).toEqual([768, 384])
    expect(contexts[0]?.drawImage).toHaveBeenCalledTimes(10)
    expect(contexts[0]?.drawImage).toHaveBeenCalledWith(image, 10, 0)
    expect(contexts[0]?.fillStyle).toBe('rgba(112, 112, 112, 0.9)')
    expect(contexts[1]?.drawImage).toHaveBeenCalledWith(image, 0, 0)
    expect(contexts[1]?.fillStyle).toBe('rgba(190, 190, 190, 0.42)')
    expect(contexts[1]?.globalCompositeOperation).toBe('source-in')
  } finally {
    getContext.mockRestore()
  }
})
