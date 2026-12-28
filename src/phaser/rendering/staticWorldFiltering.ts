import type Phaser from 'phaser'

type TextureWrapper = Phaser.Renderer.WebGL.Wrappers.WebGLTextureWrapper
type MipmapContext = Pick<WebGLRenderingContext,
  'TEXTURE_2D' | 'TEXTURE_BINDING_2D' | 'TEXTURE_MIN_FILTER' | 'LINEAR_MIPMAP_LINEAR'
  | 'bindTexture' | 'generateMipmap' | 'getParameter' | 'isContextLost' | 'texParameteri'
>
type StaticWorldTexture = {
  readonly source?: readonly {
    readonly glTexture: (Pick<TextureWrapper, 'height' | 'minFilter' | 'webGLTexture' | 'width'> & {
      readonly renderer: { readonly gl: MipmapContext }
    }) | null
  }[]
}

function powerOfTwo(size: number): boolean {
  return size > 0 && (size & (size - 1)) === 0
}

/** Only immutable, isolated artwork. Global mipmaps would bleed adjacent
 * road cells and increase the whole race atlas allocation by a third. */
export function filterStaticWorldTexture(texture: StaticWorldTexture | null): void {
  const gpu = texture?.source?.[0]?.glTexture
  if (!gpu || !powerOfTwo(gpu.width) || !powerOfTwo(gpu.height)) return
  const { gl } = gpu.renderer
  if (gpu.minFilter === gl.LINEAR_MIPMAP_LINEAR) return

  const handle = gpu.webGLTexture
  if (handle && !gl.isContextLost()) {
    // Keep the active unit and restore its native binding before returning to Phaser.
    const previous: WebGLTexture | null = gl.getParameter(gl.TEXTURE_BINDING_2D)
    if (previous !== handle) gl.bindTexture(gl.TEXTURE_2D, handle)
    try {
      gl.generateMipmap(gl.TEXTURE_2D)
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR_MIPMAP_LINEAR)
    } finally {
      if (previous !== handle) gl.bindTexture(gl.TEXTURE_2D, previous)
    }
  }
  // Phaser reapplies this filter and rebuilds the mip levels on context restoration.
  gpu.minFilter = gl.LINEAR_MIPMAP_LINEAR
}
