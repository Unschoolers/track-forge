import Phaser from 'phaser'

const NAME = 'StableQuadTextureIndex'

// Phaser 4 compares an interpolated float to integer sampler slots. Rounding
// error on rotated quads can miss every slot and turn whole triangles clear.
// Keep the existing batching, including the single-texture lighting path.
const fragmentHeader = `
#if TEXTURE_COUNT > 1
float stableQuadTextureIndex() { return floor(outTexDatum + 0.5); }
#define outTexDatum stableQuadTextureIndex()
#endif
`

export function stabilizeTextureIndex(renderer: Phaser.Scene['renderer']): void {
  if (!(renderer instanceof Phaser.Renderer.WebGL.WebGLRenderer)) return
  const node = renderer.renderNodes.getNode('BatchHandlerQuad')
  if (!(node instanceof Phaser.Renderer.WebGL.RenderNodes.BatchHandlerQuad)) return
  const manager = node.programManager
  if (!manager.getAddition(NAME)) manager.addAddition({ name: NAME, additions: { fragmentHeader } }, 0)
}
