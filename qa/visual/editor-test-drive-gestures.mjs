import assert from 'node:assert/strict'
import { expect } from '@playwright/test'
import { drawStroke } from './editor-preview-gestures.mjs'

const HALF = .5
const QUARTER = .25
const THREE_QUARTERS = .75
const ROAD_PROBE_SPACING = 6
const OPEN_TARGET_TOLERANCE = 16

export async function readDraftRoute(page, { testDrive, launch }) {
  return page.evaluate(async ({ closed, drag, half, quarter, threeQuarters, probeSpacing }) => {
    const [{ buildTrackGeometry }, { EMPTY_TERRAIN }, { ROAD_GEOMETRY }] = await Promise.all([
      import('/src/domain/track/trackGeometry.ts'),
      import('/src/domain/terrain/terrainField.ts'),
      import('/src/domain/config.ts'),
    ])
    const { editor, camera } = window.__trackForgeQa.snapshot()
    const { path, ribbon, start } = buildTrackGeometry({ points: editor.controlPoints, terrain: EMPTY_TERRAIN,
      routeKind: closed ? 'circuit' : 'point-to-point' })
    const points = path.points.map(({ x, y, distance }) => ({ x, y, distance }))
    const roadHalfWidth = ROAD_GEOMETRY.surfaceWidth * half
    const canvas = document.querySelector('#game-container canvas')
    const bounds = canvas.getBoundingClientRect()
    const centerX = bounds.left + bounds.width * half
    const centerY = bounds.top + bounds.height * half
    const project = ({ x, y }) => ({ x: centerX + (x - camera.x) * camera.zoom, y: centerY + (y - camera.y) * camera.zoom })
    const exposed = ({ x, y }) => document.elementFromPoint(x, y) === canvas
    // Sample inside each lane, clear of center markings and the road edges.
    const offset = roadHalfWidth * half
    const roadProbes = ribbon.filter((_, index) => index % probeSpacing === 0)
      .flatMap(({ center, normal }) => [-offset, offset].map(distance => project({ x: center.x + normal.x * distance, y: center.y + normal.y * distance })))
      .filter(exposed)
    const result = { points, start, roadHalfWidth, roadProbes, closed: path.closed, totalLength: path.totalLength }
    if (!drag) return result

    const screen = points.map((point, index) => ({ ...project(point), index }))
    const target = screen.slice(Math.floor(screen.length * quarter), Math.floor(screen.length * half)).find(exposed)
    const miss = [half, quarter, threeQuarters].map(fraction => ({ x: centerX, y: bounds.top + bounds.height * fraction }))
      .find(candidate => exposed(candidate) && screen.every(point => Math.hypot(point.x - candidate.x, point.y - candidate.y) > ROAD_GEOMETRY.surfaceWidth * camera.zoom))
    return { ...result, target, miss }
  }, { closed: testDrive === 'closed', drag: launch === 'drag', half: HALF, quarter: QUARTER,
    threeQuarters: THREE_QUARTERS, probeSpacing: ROAD_PROBE_SPACING })
}

export async function launchFromRoad(page, options, button, route, capturePreview) {
  const { target, miss, points } = route
  assert.ok(target && miss, 'The drag fixture needs exposed road and grass')
  const bounds = await button.boundingBox()
  assert.ok(bounds, 'The Test Drive source button needs visible bounds')
  const start = { x: bounds.x + bounds.width * HALF, y: bounds.y + bounds.height * HALF }
  const preview = page.locator('[data-drive-preview]')

  await drawStroke(page, options.input, [start, target, miss])
  await expect(preview).toBeHidden()
  await expect(page.locator('[data-screen="editor"]')).toBeVisible()
  const expected = points[target.index]
  let placement
  await drawStroke(page, options.input, [start, target], async () => {
    await expect(preview).toBeVisible()
    await expect(page.locator('[data-screen="editor"]')).toBeVisible()
    placement = await preview.evaluate(({ dataset }) => ({
      index: Number(dataset.startIndex), x: Number(dataset.worldX), y: Number(dataset.worldY), angle: Number(dataset.angle),
    }))
    const center = points[placement.index]
    assert.ok(center && Number.isFinite(placement.angle), 'The placement needs a road sample and heading')
    expect(placement.x).toBeCloseTo(center.x)
    expect(placement.y).toBeCloseTo(center.y)
    assert.ok(Math.hypot(placement.x - expected.x, placement.y - expected.y) < OPEN_TARGET_TOLERANCE,
      'Drag preview did not snap near the selected road point')
    await capturePreview()
  })
  return placement
}
