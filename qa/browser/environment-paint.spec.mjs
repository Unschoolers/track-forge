import { expect, test } from '@playwright/test'
import { runPaintAudit } from '../visual/run-paint-audit.mjs'

test('environment art preserves paint masks, fixed details, transparency and normal directions', async ({ page }) => {
  const { counts, issues } = await runPaintAudit(page)
  expect(counts.fixed).toBeGreaterThan(0)
  expect(counts.paintable).toBeGreaterThan(0)
  expect(counts.finishes).toBeGreaterThan(counts.paintable)
  expect(counts.normals).toBeGreaterThan(0)
  expect(counts.normalCells).toBeGreaterThanOrEqual(counts.normals)
  expect(counts.normals + counts.exempt).toBe(counts.sources)
  expect(issues).toEqual([])
})
