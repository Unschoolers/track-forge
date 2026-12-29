import { expect, test } from '@playwright/test'
import { runPaintAudit } from '../visual/run-paint-audit.mjs'

test('shipped environment art preserves its masks, fixed colors and transparency across finishes', async ({ page }) => {
  const { counts, issues } = await runPaintAudit(page)
  expect(counts.fixed).toBeGreaterThan(0)
  expect(counts.paintable).toBeGreaterThan(0)
  expect(counts.finishes).toBeGreaterThan(counts.paintable)
  expect(issues).toEqual([])
})
