import { expect, it, vi } from 'vitest'
import { filterStaticWorldTexture } from '@/phaser/rendering/staticWorldFiltering'

class TextureHandle {
  constructor(readonly label: string) {}
}

function fixture(width = 256, height = 128, previous: WebGLTexture | null = new TextureHandle('prior')) {
  const artwork = new TextureHandle('artwork')
  let bound = previous
  const mipmaps = new Set<WebGLTexture | null>()
  const filters = new Map<WebGLTexture | null, number>()
  const gl = {
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    TEXTURE_2D: 0x0de1,
    TEXTURE_BINDING_2D: 0x8069,
    TEXTURE_MIN_FILTER: 0x2801,
    activeTexture: vi.fn(),
    bindTexture: vi.fn((_target: number, handle: WebGLTexture | null) => { bound = handle }),
    generateMipmap: vi.fn((_target: number) => { mipmaps.add(bound) }),
    getParameter: vi.fn((_parameter: number) => bound),
    isContextLost: vi.fn(() => false),
    texParameteri: vi.fn((_target: number, _parameter: number, value: number) => { filters.set(bound, value) }),
  } as const
  const renderer = Object.freeze({ gl, mipmapFilter: null })
  const gpu = { renderer, width, height, webGLTexture: artwork, minFilter: Number(gl.LINEAR) }
  return { artwork, filters, gl, gpu, mipmaps, texture: { source: [{ glTexture: gpu }] } }
}

it.each([new TextureHandle('prior'), null])('creates mipmaps on the artwork and restores the active unit binding (%s)', previous => {
  const { artwork, filters, gl, gpu, mipmaps, texture } = fixture(256, 128, previous)
  filterStaticWorldTexture(texture)
  filterStaticWorldTexture(texture)

  expect(mipmaps).toEqual(new Set([artwork]))
  expect(filters).toEqual(new Map([[artwork, gl.LINEAR_MIPMAP_LINEAR]]))
  expect(gl.generateMipmap).toHaveBeenCalledExactlyOnceWith(gl.TEXTURE_2D)
  expect(gl.texParameteri).toHaveBeenCalledExactlyOnceWith(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
  expect(gl.getParameter).toHaveBeenCalledExactlyOnceWith(gl.TEXTURE_BINDING_2D)
  expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(previous)
  expect(gl.activeTexture).not.toHaveBeenCalled()
  expect(gpu.minFilter).toBe(gl.LINEAR_MIPMAP_LINEAR)
  expect(gpu.renderer.mipmapFilter).toBeNull()
})

it.each([[0, 128], [192, 128], [256, 96]])('keeps the base filter for unsupported %sx%s texture dimensions', (width, height) => {
  const { gl, gpu, texture } = fixture(width, height)
  filterStaticWorldTexture(texture)
  expect(gl.getParameter).not.toHaveBeenCalled()
  expect(gl.generateMipmap).not.toHaveBeenCalled()
  expect(gpu.minFilter).toBe(gl.LINEAR)
})

it('records the intended filter for Phaser to apply when a lost context is restored', () => {
  const { gl, gpu, texture } = fixture()
  gl.isContextLost.mockReturnValue(true)
  filterStaticWorldTexture(texture)
  expect(gl.bindTexture).not.toHaveBeenCalled()
  expect(gl.generateMipmap).not.toHaveBeenCalled()
  expect(gpu.minFilter).toBe(gl.LINEAR_MIPMAP_LINEAR)
})

it('restores the previous binding when mipmap setup throws', () => {
  const previous = new TextureHandle('prior')
  const { gl, gpu, texture } = fixture(256, 128, previous)
  gl.generateMipmap.mockImplementation(() => { throw new Error('Unexpected mipmap failure') })
  expect(() => filterStaticWorldTexture(texture)).toThrow('Unexpected mipmap failure')
  expect(gl.getParameter(gl.TEXTURE_BINDING_2D)).toBe(previous)
  expect(gpu.minFilter).toBe(gl.LINEAR)
})
