import assert from 'node:assert/strict'
import { join } from 'node:path'
import { expect } from '@playwright/test'

const driveTimeout = 45_000
const base = 5
const stock = [base, base, base, base]
const loop = { left: 0.25, right: 0.72, top: 0.24, bottom: 0.76, entry: 0.14, exit: 0.84, middle: 0.5 }
const powered = [base, base, base + 1, base - 1]

async function drawCircuit(page, out, tap) {
  await tap('drift-draw-circuit')
  const board = page.locator('.drift-board canvas')
  await expect(board).toBeVisible({ timeout: driveTimeout })
  const box = await board.boundingBox()
  assert.ok(box)
  const done = page.locator('[data-action="drift-drawing-done"]')
  await expect(done).toBeDisabled()
  const { left, right, top, bottom, entry, exit, middle } = loop
  const points = [[left, bottom], [right, bottom], [exit, middle], [right, top], [left, top], [entry, middle]]
  for (const [x, y] of points) await board.tap({ position: { x: x * box.width, y: y * box.height } })
  await expect(done).toBeEnabled()
  await tap('drift-clear')
  await expect(done).toBeDisabled()
  await tap('drift-undo')
  await expect(done).toBeEnabled()
  await page.getByLabel('Time limit (s)', { exact: true }).fill('38')
  await page.screenshot({ path: join(out, 'drawing.png') })
  await done.tap()
  await expect(page.locator('.drift-hint')).toContainText('2 laps · 38 s')
  await tap('drift-edit-track')
  await expect(page.getByLabel('Time limit (s)', { exact: true })).toHaveValue('38')
  await done.tap()
}

export async function checkDrift(page, out) {
  const action = name => page.locator(`[data-action="${name}"]:visible`)
  const tap = name => action(name).tap()
  const choice = name => page.locator('.drift-options').getByText(name, { exact: true })
  await tap('home-drift')
  await drawCircuit(page, out, tap)
  await choice('Green').tap()
  const map = () => page.locator('.drift-map canvas').evaluate(canvas => canvas.toDataURL())
  const before = await map()
  await tap('drift-tune')
  const values = () => page.locator('.drift-garage .garage-stat-slider').evaluateAll(nodes => nodes.map(n => n.valueAsNumber))
  await expect(page.locator('.drift-garage .modal-subtitle')).toHaveText('Green · Drift only')
  await tap('garage-minus-braking')
  await tap('garage-plus-power')
  await page.screenshot({ path: join(out, 'garage.png') })
  await tap('drift-tuning-save')
  await action('drift-tune').waitFor()
  assert.equal(await map(), before, 'Tuning must preserve the course')
  await tap('drift-tune')
  assert.deepEqual(await values(), powered)
  await tap('drift-tuning-reset')
  assert.deepEqual(await values(), stock)
  await tap('close-dialog')
  await tap('drift-tune')
  assert.deepEqual(await values(), powered)
  await tap('close-dialog')
  await tap('drift-settings')
  await page.getByLabel('Course name', { exact: true }).fill('Harbor Loop')
  await page.getByLabel('Time limit (s)', { exact: true }).fill('28')
  await page.getByLabel('Laps', { exact: true }).fill('1')
  await tap('drift-save')
  const title = page.locator('.drift-modal .modal-title')
  await expect(title).toHaveText('Harbor Loop')
  await tap('drift-courses')
  const open = page.getByRole('button', { name: /^Open Harbor Loop, 1 lap · 28 s/ })
  await expect(open).toBeVisible()
  await page.screenshot({ path: join(out, 'courses.png') })
  await page.getByRole('button', { name: 'Delete Harbor Loop' }).tap()
  await page.screenshot({ path: join(out, 'confirm.png') })
  await tap('drift-cancel-delete')
  await open.tap()
  await expect(title).toHaveText('Harbor Loop')
  await expect(page.locator('.drift-hint')).toContainText('1 lap · 28 s')
  assert.equal((await map()) === before, true, 'Reopening must preserve the drawn course')
  await choice('Green').tap()
  await page.screenshot({ path: join(out, 'editor.png') })
  await tap('close-dialog')
  await open.tap()
  await expect(page.locator('.drift-solo .modal-title')).toHaveText('Harbor Loop')
  await expect(page.locator('.drift-solo .modal-subtitle')).toHaveText('1 lap · 28 s')
  await expect(action('drift-start')).toBeEnabled({ timeout: driveTimeout })
  await choice('Green').tap()
  await page.screenshot({ path: join(out, 'solo.png') })
  await tap('drift-start')
  await page.locator('.drift-score:visible').first().waitFor({ timeout: driveTimeout })
  await page.screenshot({ path: join(out, 'drive.png') })
  await checkRetry(page, out, tap)
  console.log('Drift passed. Drew and saved a circuit, tuned Green, launched Solo, timed out and retried.')
}

async function checkRetry(page, out, tap) {
  // Drive straight past turn one and let the entire 28-second race clock expire.
  const raceTimeout = 120_000
  await expect(page.locator('.drift-points')).toHaveText('DNF', { timeout: raceTimeout })
  await page.screenshot({ path: join(out, 'timeout.png') })
  await tap('drift-retry')
  await page.locator('.drift-score:visible').first().waitFor({ timeout: driveTimeout })
  await tap('pause')
  await expect(page.locator('.pause-modal .modal-title')).toHaveText('Drift paused')
  await tap('abandon-race')
  await expect(page.locator('.drift-solo .modal-title')).toHaveText('Harbor Loop')
  await expect(page.locator('[data-action="drift-tune"]:visible')).toHaveText('Tune Green')
}
