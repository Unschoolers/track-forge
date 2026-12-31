import type Phaser from 'phaser'
import { expect, it, vi } from 'vitest'
import { PAINT_SAMPLES } from '@/domain/track/texturePaint'
import { GroundTextureRenderer } from '@/phaser/rendering/environmentRenderer'

const { renderPaint, renderOverview, hideOverview } = vi.hoisted(() => ({
  renderPaint: vi.fn(), renderOverview: vi.fn(), hideOverview: vi.fn(),
}))

vi.mock('@/phaser/rendering/groundPaintRenderer', () => ({ GroundPaintRenderer: class { render = renderPaint; destroy() {} } }))
vi.mock('@/phaser/rendering/editorGroundOverview', () => ({ EditorGroundOverview: class { render = renderOverview; hide = hideOverview } }))

it('keeps authored paint above the Cityscape parking base and restores normal ground on theme change', () => {
  const image = {
    setOrigin: vi.fn().mockReturnThis(), setDepth: vi.fn().mockReturnThis(), setPosition: vi.fn().mockReturnThis(),
    setTexture: vi.fn().mockReturnThis(), setVisible: vi.fn().mockReturnThis(),
  }
  const scene = { textures: { exists: () => true }, add: { image: vi.fn(() => image) } } as unknown as Phaser.Scene
  const renderer = new GroundTextureRenderer(scene, true)
  const view = { centerX: -1_800, centerY: 2_900, width: 390, height: 370, zoom: 1, rotation: 0 }
  const ground = { canvas: {} as HTMLCanvasElement, worldSize: 384 }
  const paint = [{ x: -7, y: 11, data: 'B'.repeat(PAINT_SAMPLES) }]

  renderer.render(view, false, 'grass', true)
  expect(image.setTexture).toHaveBeenLastCalledWith(expect.stringContaining('trackforge-grass'), undefined)
  renderer.setEditorGroundReplacement(ground)
  renderer.render(view, false, 'cityscape', true, paint)
  expect(renderOverview).toHaveBeenLastCalledWith(view, 'cityscape', false, undefined, ground)
  expect(renderPaint).toHaveBeenLastCalledWith(view, paint, false, 'cityscape')
  expect(image.setVisible).toHaveBeenLastCalledWith(false)

  renderer.setEditorGroundReplacement(undefined)
  renderer.render(view, false, 'desert', true)
  expect(hideOverview).toHaveBeenCalledTimes(2)
  expect(image.setTexture).toHaveBeenLastCalledWith(expect.stringContaining('trackforge-desert'), undefined)
  expect(image.setVisible).toHaveBeenLastCalledWith(true)
})
