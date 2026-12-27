// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest'
import { filterVehicleArt } from '@/phaser/rendering/vehicleFiltering'

afterEach(() => vi.restoreAllMocks())

it('prefilters body and lighting map at matching resolution and preserves the original for menus', () => {
  const drawImage = vi.fn()
  const context = { imageSmoothingQuality: 'low', drawImage }
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => Object.assign(Object.create(null), context))
  const car = new Image(768, 374)
  const map = new Image(768, 374)
  const body = filterVehicleArt(car, 96)
  expect(body).toMatchObject({ width: 96, height: 47 })
  expect(filterVehicleArt(map, body.width)).toMatchObject({ width: 96, height: 47 })
  expect(drawImage.mock.calls).toEqual([[car, 0, 0, 96, 47], [map, 0, 0, 96, 47]])
  expect(car.width).toBe(768)
  expect(filterVehicleArt(body, 192)).toBe(body)
  expect(filterVehicleArt(car, 192)).toMatchObject({ width: 192, height: 94 })
})
