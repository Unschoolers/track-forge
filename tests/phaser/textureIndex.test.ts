import Phaser from 'phaser'
import { expect, it, vi } from 'vitest'
import { stabilizeTextureIndex } from '@/phaser/rendering/textureIndex'

vi.mock('phaser', () => {
  class BatchHandlerQuad {
    private readonly additions = new Set<string>()
    programManager = {
      getAddition: (name: string) => this.additions.has(name),
      addAddition: vi.fn(({ name }: { name: string }) => this.additions.add(name)),
    }
  }
  class WebGLRenderer {
    private readonly quad = new BatchHandlerQuad()
    renderNodes = { getNode: (name: string) => name === 'BatchHandlerQuad' ? this.quad : null }
  }
  return { default: { Game: class {}, Renderer: { WebGL: { WebGLRenderer, RenderNodes: { BatchHandlerQuad } } } } }
})

it('installs the sampler correction before texture lookup only once across scene restarts', () => {
  const renderer = new Phaser.Renderer.WebGL.WebGLRenderer(new Phaser.Game())
  stabilizeTextureIndex(renderer)
  stabilizeTextureIndex(renderer)
  const node = renderer.renderNodes.getNode('BatchHandlerQuad')
  if (!(node instanceof Phaser.Renderer.WebGL.RenderNodes.BatchHandlerQuad)) throw new Error('Missing quad handler')
  expect(node.programManager.addAddition).toHaveBeenCalledExactlyOnceWith({
    name: expect.any(String),
    additions: { fragmentHeader: expect.stringContaining('floor(outTexDatum + 0.5)') },
  }, 0)
})
