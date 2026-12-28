import { describe, expect, it } from 'vitest'
import {
  applyEditorCameraAction,
  editorScreenToWorld,
  fitEditorCamera,
  minimumEditorManualZoom,
  revealEditorSelection,
} from '@/phaser/camera/editorCamera'

describe('editor camera', () => {
  it('fits track bounds inside the viewport with legacy padding', () => {
    expect(
      fitEditorCamera(
        [
          { x: -200, y: -300 },
          { x: 200, y: 300 },
        ],
        { width: 800, height: 1000 },
      ),
    ).toEqual({ x: 0, y: 0, zoom: 1 })
  })

  it('applies clamped zoom and fit requests deterministically', () => {
    const camera = { x: 10, y: 20, zoom: 1 }
    expect(
      applyEditorCameraAction(camera, 'zoom-in', [], {
        width: 400,
        height: 600,
      }),
    ).toEqual({ x: 10, y: 20, zoom: 1.2 })
    expect(
      applyEditorCameraAction(
        { x: 0, y: 0, zoom: 2.65 },
        'zoom-in',
        [],
        { width: 400, height: 600 },
      ).zoom,
    ).toBe(2.7)
    expect(
      applyEditorCameraAction(camera, 'fit', [], {
        width: 400,
        height: 600,
      }),
    ).toEqual({ x: 0, y: 0, zoom: 1 })
  })
  it('fits Papou-sized landscape tracks instead of cutting off both ends', () => {
    const bounds = [
      { x: -1127.46, y: -3037.36 },
      { x: 780.22, y: 335.75 },
    ]
    for (const viewport of [
      { width: 320, height: 568 },
      { width: 844, height: 390 },
    ]) {
      const camera = fitEditorCamera(bounds, viewport)
      expect(camera.zoom).toBeLessThan(0.16)
      for (const point of bounds) {
        const screenX = (point.x - camera.x) * camera.zoom + viewport.width / 2
        const screenY = (point.y - camera.y) * camera.zoom + viewport.height / 2
        expect(screenX).toBeGreaterThanOrEqual(0)
        expect(screenX).toBeLessThanOrEqual(viewport.width)
        expect(screenY).toBeGreaterThanOrEqual(0)
        expect(screenY).toBeLessThanOrEqual(viewport.height)
      }
    }
  })

  it('allows zoom out below 0.16 without losing position or allowing zero zoom', () => {
    const viewport = { width: 844, height: 390 }
    const large = fitEditorCamera([
      { x: -1127, y: -3037 }, { x: 781, y: 336 },
    ], viewport)
    const zoomed = applyEditorCameraAction(large, 'zoom-out', [], viewport)
    expect(zoomed.zoom).toBeLessThan(large.zoom)
    expect(zoomed.x).toBe(large.x)
    expect(zoomed.y).toBe(large.y)
    let camera = large
    for (let i = 0; i < 30; i += 1) {
      camera = applyEditorCameraAction(camera, 'zoom-out', [], viewport)
    }
    expect(camera.zoom).toBeGreaterThan(0)
  })

  it('bounds manual zoom-out by the road budget on both mobile and desktop', () => {
    for (const viewport of [{ width: 390, height: 844 }, { width: 844, height: 390 }]) {
      const floor = minimumEditorManualZoom(viewport)
      expect(floor).toBeCloseTo(844 / 25_000)
      let camera = { x: 100, y: 200, zoom: 1 }
      for (let i = 0; i < 60; i += 1) {
        camera = applyEditorCameraAction(camera, 'zoom-out', [], viewport)
      }
      expect(camera).toEqual({ x: 100, y: 200, zoom: floor })
      expect(applyEditorCameraAction(camera, 'zoom-out', [], viewport)).toEqual(camera)
      // A saturated zoom button must not move the camera to the track center.
      const panned = { ...camera, x: 4_000, y: -3_000 }
      expect(applyEditorCameraAction(panned, 'zoom-out', [{ x: -1_000, y: 0 }, { x: 1_000, y: 0 }], viewport)).toEqual(panned)
    }
  })

  it('allows Fit track to show a legacy oversized road without letting zoom-out shrink it further', () => {
    const viewport = { width: 390, height: 844 }
    const points = [{ x: 0, y: -30_000 }, { x: 0, y: 30_000 }]
    const fitted = fitEditorCamera(points, viewport)
    expect(fitted.zoom).toBeLessThan(minimumEditorManualZoom(viewport))
    expect(applyEditorCameraAction(fitted, 'zoom-out', points, viewport).zoom).toBe(fitted.zoom)
    expect(applyEditorCameraAction(fitted, 'zoom-in', points, viewport).zoom).toBeGreaterThan(fitted.zoom)
    const panned = { ...fitted, x: 4000, y: -5000 }
    let camera = panned
    for (let i = 0; i < 5; i++) camera = applyEditorCameraAction(camera, 'zoom-out', points, viewport)
    expect(camera).toEqual(panned)
    expect(applyEditorCameraAction(camera, 'fit', points, viewport)).toEqual(fitted)
  })

  it('fits a long road in the clear space on a short viewport', () => {
    const viewport = {
      width: 320,
      height: 180,
      coveredAreas: [
        { left: 0, right: 320, top: 0, bottom: 80 },
        { left: 0, right: 320, top: 120, bottom: 180 },
      ],
    }
    const road = [{ x: 0, y: -30_000 }, { x: 0, y: 30_000 }]
    const camera = fitEditorCamera(road, viewport)
    expect(camera.zoom).toBeLessThan(0.001)
    for (const point of road) {
      const screenY = viewport.height / 2 + (point.y - camera.y) * camera.zoom
      expect(screenY).toBeGreaterThan(80)
      expect(screenY).toBeLessThan(120)
    }
  })

})

describe('revealing inspected scenery', () => {
  const camera = { x: 0, y: 0, zoom: 1 }
  const landscape = {
    width: 300, height: 200,
    coveredAreas: [{ left: 0, right: 160, top: 95, bottom: 200 }],
  }

  it('keeps the same camera when the selection has clearance or there is no HUD', () => {
    expect(revealEditorSelection(camera, landscape, { x: 124, y: -74 }, 20)).toBe(camera)
    expect(revealEditorSelection(camera, { width: 300, height: 200 }, { x: 500, y: 500 }, 20)).toBe(camera)
  })

  it('pans just enough to clear a bottom dock while preserving the current zoom', () => {
    const viewport = {
      width: 320, height: 568,
      coveredAreas: [{ left: 0, right: 320, top: 420, bottom: 568 }],
    }
    const zoomed = { ...camera, zoom: 2 }
    const selection = { x: 30, y: 63 }
    const revealed = revealEditorSelection(zoomed, viewport, selection, 12)
    expect(revealed).toEqual({ x: 0, y: 10, zoom: 2 })
    expect(revealEditorSelection(revealed, viewport, selection, 12)).toBe(revealed)
  })

  it('pans into the nearest clear region even when another region is larger', () => {
    expect(revealEditorSelection(camera, landscape, { x: 5, y: 5 }, 20)).toEqual({ x: -31, y: 0, zoom: 1 })
  })

  it('centers an oversized selection in the largest clear region at its current zoom', () => {
    expect(revealEditorSelection(camera, landscape, { x: 5, y: 5 }, 90)).toEqual({ x: 5, y: 57.5, zoom: 1 })
  })

  it('holds the camera when the HUD covers the entire viewport', () => {
    const viewport = { width: 300, height: 200, coveredAreas: [{ left: 0, right: 300, top: 0, bottom: 200 }] }
    expect(revealEditorSelection(camera, viewport, { x: 80, y: 25 }, 20)).toBe(camera)
  })
})

describe('editor pointer conversion before the next render', () => {
  it('uses the current center and zoom, including immediate consecutive changes', () => {
    const camera = { x: 100, y: -200, zoom: 1 }
    const viewport = { width: 400, height: 800 }
    const pointer = { x: 300, y: 500 }
    expect(editorScreenToWorld(pointer, camera, viewport)).toEqual({ x: 200, y: -100 })
    camera.zoom = 2
    camera.x = 150
    camera.y = -100
    expect(editorScreenToWorld(pointer, camera, viewport)).toEqual({ x: 200, y: -50 })
    expect(editorScreenToWorld({ x: 200, y: 400 }, camera, viewport)).toEqual({ x: 150, y: -100 })
    expect(editorScreenToWorld(pointer, camera, { width: 800, height: 400 })).toEqual({ x: 100, y: 50 })
  })
})
