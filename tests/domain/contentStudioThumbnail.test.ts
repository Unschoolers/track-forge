import { expect, it } from 'vitest'
import { decodeStudioThumbnail } from '../../src/domain/contentStudio/catalog.js'
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
it('validates bounded raster thumbnails and their dimensions', () => {
  const thumbnail = { dataUrl: png, width: 2, height: 1 }
  expect(decodeStudioThumbnail(thumbnail)).toEqual(thumbnail)
  expect(() => decodeStudioThumbnail({ ...thumbnail, width: 129 })).toThrow()
  expect(() => decodeStudioThumbnail({ ...thumbnail, dataUrl: png + 'A'.repeat(32768) })).toThrow()
  expect(() => decodeStudioThumbnail({ ...thumbnail, height: 2 })).toThrow()
})
