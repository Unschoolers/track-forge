import { expect, it } from 'vitest'
import { decodeStudioThumbnail } from '../../src/domain/contentStudio/catalog.js'
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAIAAAABCAYAAAD0In+KAAAAEUlEQVR4nGP8z8Dwn4GBgQEADQUCAOAHawIAAAAASUVORK5CYII='
it('validates bounded raster thumbnails and their dimensions', () => {
  const thumbnail = { dataUrl: png, width: 2, height: 1 }
  expect(decodeStudioThumbnail(thumbnail)).toEqual(thumbnail)
  expect(() => decodeStudioThumbnail({ ...thumbnail, width: 513 })).toThrow()
  expect(() => decodeStudioThumbnail({ ...thumbnail, dataUrl: png + 'A'.repeat(128 * 1024) })).toThrow()
  expect(() => decodeStudioThumbnail({ ...thumbnail, height: 2 })).toThrow()
})

it('accepts high-resolution vehicle thumbnails', () => {
  const thumbnail = { dataUrl: 'data:image/webp;base64,UklGRhgBAABXRUJQVlA4IAwBAABQGACdASoAAsAAPpFIoU0lpCMiICgAsBIJaW7hd2EaHAAAE94JyHvtk5D32ych77ZOQ99snIe+2TkPfbJyHvtk5D32ych77ZOQ99snIiB5OQ99snIe+2TkPfbKBl4uTkPfbJyHvtk5D34AgHvtk5D32ych77ZOREDych77ZOQ99snIe+2UDLxcnIe+2TkPfbJyHvwBAPfbJyHvtk5D32yciIHk5D32ych77ZOQ99soGXi5OQ99snIe+2TkPfgCAe+2TkPfbJyHvtkxAAD+/68UX//Ys5bAvH//+5wP+5wP+5wP424WMlNoFlRJsBAh5vmKh8xzvmOd8xzvmOd8xzvmOd8xzvmOd8wAAAAA', width: 512, height: 192 }
  expect(decodeStudioThumbnail(thumbnail)).toEqual(thumbnail)
})
