import assert from 'node:assert/strict'
import { join } from 'node:path'
import { expect } from '@playwright/test'

const driveTimeout = 45_000
const circuit = [
  { x: -300, y: 260 }, { x: 300, y: 260 }, { x: 430, y: 0 },
  { x: 300, y: -260 }, { x: -300, y: -260 }, { x: -430, y: 0 },
]
const zoomSteps = 6
const expansion = 2
const artwork = { oasis: -180, cactus: 230 }
const readDraft = page => page.evaluate(() => window.__trackForgeQa.snapshot().editor)
const base = 5
const stock = [base, base, base, base]
const powered = [base, base, base + 1, base - 1]

function controls(page) {
  const action = name => page.locator(`[data-action="${name}"]:visible`)
  return { action, tap: name => action(name).tap() }
}

async function screenshot(page, out, name) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  await page.screenshot({ path: join(out, `${name}.png`), animations: 'disabled', scale: 'css' })
}

async function editorCanvasPoint(page, point) {
  return page.evaluate(({ x, y }) => {
    const canvas = document.querySelector('#game-container canvas')
    if (!canvas) throw new Error('Editor game canvas is missing')
    const camera = window.__trackForgeQa.snapshot().camera
    if (!camera) throw new Error('Editor camera snapshot is missing')
    const bounds = canvas.getBoundingClientRect()
    const half = 0.5
    const screenX = bounds.left + bounds.width * half + (x - camera.x) * camera.zoom
    const screenY = bounds.top + bounds.height * half + (y - camera.y) * camera.zoom
    return {
      x: screenX,
      y: screenY,
      left: bounds.left,
      right: bounds.right,
      top: bounds.top,
      bottom: bounds.bottom,
      canvasTarget: document.elementFromPoint(screenX, screenY) === canvas,
    }
  }, point)
}

async function tapCoursePoint(page, point) {
  const screen = await editorCanvasPoint(page, point)
  assert.ok(screen.x > screen.left && screen.x < screen.right && screen.y > screen.top && screen.y < screen.bottom,
    `Fitted Drift point (${point.x}, ${point.y}) is outside the game canvas`)
  assert.ok(screen.canvasTarget, `Fitted Drift point (${point.x}, ${point.y}) is covered by an editor control`)
  await page.touchscreen.tap(screen.x, screen.y)
}

async function editorAction(page, drawer, action) {
  const target = controls(page).action(action)
  if (!await target.isVisible()) await page.locator(`.editor-${drawer}-summary`).tap()
  await target.tap()
}

async function expandCircuit(page, original, tap) {
  const points = async () => (await readDraft(page)).controlPoints
  const span = list => Math.max(...list.map(point => point.x)) - Math.min(...list.map(point => point.x))
  await editorAction(page, 'view', 'expand-track')
  const expanded = await points()
  assert.equal(span(expanded), span(original) * expansion, 'Expand should double the width of the road layout')
  assert(expanded.some(point => point.x < 0), 'The course should cross the old lot boundary')
  await tap('undo')
  await expect.poll(points).toEqual(original)
  await tap('redo')
  await expect.poll(points).toEqual(expanded)
  return expanded
}

async function decorateCircuit(page, out, tap) {
  await tap('editor-menu')
  await page.getByRole('combobox', { name: 'Environment' }).selectOption('desert')
  await tap('close-dialog')
  await expect.poll(() => readDraft(page)).toMatchObject({ environmentId: 'desert' })
  for (const [tool, brush, x] of [
    ['texture', 'texture-material-1', 0], ['zone', 'zone-kind-desert-oasis', artwork.oasis], ['tree', 'scenery-desert-cactus', artwork.cactus],
  ]) {
    await editorAction(page, 'toolbox', tool)
    await tap(brush)
    const before = await readDraft(page)
    await tapCoursePoint(page, { x, y: 0 })
    await expect.poll(async () => (await readDraft(page)).history).toBeGreaterThan(before.history)
    await screenshot(page, out, `drift-${tool}`)
  }
  await expect.poll(() => readDraft(page)).toMatchObject({ scenery: [{ kind: 'desert-cactus' }] })
  await tap('swap-road-props')
}

async function drawCircuit(page, out, tap) {
  const editor = page.locator('[data-screen="editor"][data-editor-game="drift"]')
  await expect(editor).toBeVisible({ timeout: driveTimeout })
  await expect(page.locator('[data-screen="home"]')).toHaveCount(0)
  await expect(page.locator('.drift-board')).toHaveCount(0)
  await expect(editor.locator('.topbar-title')).toBeVisible()
  await expect(editor.locator('.editor-game-name')).toHaveText('Drift')
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().camera)).toMatchObject({ zoom: expect.any(Number) })
  const emptyDraft = await page.evaluate(() => window.__trackForgeQa.snapshot().editor.controlPoints)
  await screenshot(page, out, 'drift-editor-blank')

  for (let step = 0; step < zoomSteps; step++) await editorAction(page, 'view', 'zoom-out')
  for (const point of [...circuit, circuit[0]]) await tapCoursePoint(page, point)
  const original = (await readDraft(page)).controlPoints
  // The standard editor subdivides long edges at this zoom.
  assert(original.length > circuit.length)
  for (const tap of circuit) {
    assert(original.some(point => Math.hypot(point.x - tap.x, point.y - tap.y) < 6), 'A tapped corner is missing')
  }
  assert.equal(original[0].x, original.at(-1).x)
  assert.equal(original[0].y, original.at(-1).y)
  const drawn = await expandCircuit(page, original, tap)
  await decorateCircuit(page, out, tap)
  const seconds = page.locator('#play-seconds')
  const laps = page.locator('#drift-laps')
  await expect(seconds).toBeVisible()
  await expect(laps).toBeVisible()
  await seconds.fill('38')
  await seconds.dispatchEvent('change')
  await laps.fill('3')
  await laps.dispatchEvent('change')
  await expect(seconds).toHaveValue('38')
  await expect(laps).toHaveValue('3')
  await screenshot(page, out, 'drift-editor-drawing')

  await tap('clear-track')
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().editor.controlPoints)).toEqual(emptyDraft)
  await screenshot(page, out, 'drift-editor-clear')
  await tap('undo')
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().editor.controlPoints)).toEqual(drawn)

  const originalViewport = page.viewportSize()
  if (originalViewport && originalViewport.width < originalViewport.height) {
    try {
      await page.setViewportSize({ width: originalViewport.height, height: originalViewport.width })
      await expect(editor).toBeVisible()
      await editorAction(page, 'view', 'fit-track')
      await screenshot(page, out, 'drift-editor-landscape')
    } finally {
      await page.setViewportSize(originalViewport)
      await expect(editor).toBeVisible()
      await editorAction(page, 'view', 'fit-track')
    }
  }

  const testDrive = controls(page).action('editor-test-drive')
  await expect(testDrive).toBeEnabled({ timeout: driveTimeout })
  await testDrive.tap()
  await expect(page.locator('.drift-score:visible').first()).toBeVisible({ timeout: driveTimeout })
  await screenshot(page, out, 'drift-play')
  await tap('pause')
  await expect(page.locator('.pause-modal .modal-title')).toHaveText('Drift paused')
  await tap('abandon-race')
  await expect(editor).toBeVisible()
  await screenshot(page, out, 'drift-editor-return')
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().editor.controlPoints)).toEqual(drawn)
  return editor
}

async function saveCourse(page, tap, name) {
  await tap('save-track')
  if (name) {
    await page.locator('#track-name-input').fill(name)
    await tap('save-name')
    await expect(page.locator('#track-name-input')).toBeHidden()
  }
  await expect(page.locator('[data-screen="editor"][data-editor-game="drift"]')).toBeVisible()
}

async function createDriftCourse(page, tap, route = 'circuit') {
  await tap('tracks')
  await page.getByRole('button', { name: 'Create', exact: true }).tap()
  await tap('new-track')
  const picker = page.getByRole('dialog', { name: 'New track' })
  await expect(picker).toBeVisible()
  if (route === 'point-to-point') await picker.getByRole('button', { name: /Point to point/ }).tap()
  await picker.getByRole('button', { name: 'Drift', exact: true }).tap()
  await picker.getByRole('button', { name: 'Create track', exact: true }).tap()
  await expect(page.locator('[data-screen="editor"][data-editor-game="drift"]')).toBeVisible({ timeout: driveTimeout })
}

async function openDriftLibrary(page, tap) {
  await tap('tracks')
  await page.getByRole('button', { name: 'Choose track', exact: true }).tap()
  await controls(page).action('library-mode-drift').tap()
  await expect(page.locator('.track-library-modal')).toBeVisible()
}

async function leaveEditorForDriftLibrary(page, tap) {
  await tap('home')
  await expect(page.locator('[data-screen="home"]')).toBeVisible()
  await openDriftLibrary(page, tap)
}

async function openSavedCourse(page, out, tap) {
  await leaveEditorForDriftLibrary(page, tap)
  const library = page.locator('.track-library-modal')
  await expect(library).toBeVisible()
  const open = page.getByRole('button', { name: /^Race Harbor Loop,/ })
  await expect(open).toBeVisible()
  await page.getByLabel('More actions for Harbor Loop').tap()
  await page.getByRole('button', { name: 'Delete Harbor Loop' }).tap()
  await expect(page.locator('.track-delete-modal')).toContainText('Harbor Loop')
  await screenshot(page, out, 'confirm')
  await tap('cancel-track-delete')
  await open.tap()
  await expect(page.locator('.drift-solo .modal-title')).toHaveText('Harbor Loop')
}

async function tuneGreen(page, out, tap) {
  const values = () => page.locator('.garage-modal .garage-stat-slider').evaluateAll(nodes => nodes.map(node => node.valueAsNumber))
  const lens = controls(page).action('drift-tune').locator('lg-panel')
  await expect(lens).toHaveCount(1)
  await tap('car-green')
  await expect(lens).toHaveCount(1)
  const map = () => page.locator('.drift-map canvas').evaluate(canvas => canvas.toDataURL())
  await expect(controls(page).action('drift-start')).toBeEnabled({ timeout: driveTimeout })
  const before = await map()
  await tap('drift-tune')
  await expect(controls(page).action('garage-tune-drift')).toHaveAttribute('aria-pressed', 'true')
  await expect(controls(page).action('garage-car-green')).toHaveAttribute('aria-pressed', 'true')
  await tap('garage-minus-braking')
  await tap('garage-plus-power')
  await screenshot(page, out, 'garage')
  await tap('garage-tune-race')
  await expect(controls(page).action('garage-tune-race')).toHaveAttribute('aria-pressed', 'true')
  await expect(controls(page).action('garage-plus-speed')).toBeVisible()
  await tap('garage-tune-drift')
  assert.deepEqual(await values(), powered)
  await tap('garage-save')
  await tap('close-dialog')
  await expect(page.locator('[data-action="drift-tune"]:visible')).toBeVisible()
  await expect(controls(page).action('drift-start')).toBeEnabled({ timeout: driveTimeout })
  assert.equal(await map(), before, 'Tuning must preserve the course rendering')
  await tap('drift-tune')
  await expect(controls(page).action('garage-tune-drift')).toHaveAttribute('aria-pressed', 'true')
  await expect(controls(page).action('garage-car-green')).toHaveAttribute('aria-pressed', 'true')
  assert.deepEqual(await values(), powered)
  await tap('garage-reset')
  assert.deepEqual(await values(), stock)
  await tap('close-dialog')
  await tap('garage-discard')
  await tap('drift-tune')
  assert.deepEqual(await values(), powered)
  await tap('close-dialog')
  await tap('drift-edit-course')
  await expect(page.locator('[data-screen="editor"][data-editor-game="drift"]')).toBeVisible()
  await expect.poll(() => readDraft(page)).toMatchObject({ environmentId: 'desert', scenery: [{ kind: 'desert-cactus' }] })
  await screenshot(page, out, 'drift-editor-edit')
  await saveCourse(page, tap)
  return map
}

async function advanceRun(page, steps) {
  const maxStep = 20
  await page.locator('.drift-score:visible').first().waitFor({ timeout: driveTimeout })
  for (let step = 0; step < steps; step++) {
    await page.evaluate(seconds => {
      if (window.__trackForgeQa.snapshot().mode === 'race') window.__trackForgeQa.advanceRace(seconds)
    }, maxStep)
  }
}

async function checkPersonalBest(page, out, tap) {
  await tap('close-dialog')
  await tap('close-dialog')
  await createDriftCourse(page, tap, 'point-to-point')
  await expect(page.locator('[data-screen="editor"][data-editor-game="drift"]')).toBeVisible({ timeout: driveTimeout })
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().camera)).toMatchObject({ zoom: expect.any(Number) })
  await tapCoursePoint(page, { x: -140, y: 0 })
  await tapCoursePoint(page, { x: 140, y: 0 })
  await saveCourse(page, tap, 'Straight shot')
  await leaveEditorForDriftLibrary(page, tap)
  const open = page.getByRole('button', { name: /^Race Straight shot,/ })
  await open.tap()
  const hint = page.locator('.drift-hint')
  await tap('car-blue')
  await expect(hint).toHaveText('Finish to set a personal best.')
  await expect(controls(page).action('drift-start')).toBeEnabled({ timeout: driveTimeout })
  await tap('drift-start')
  await advanceRun(page, 1)
  await expect(page.locator('.drift-outcome')).toHaveText('New personal best', { timeout: driveTimeout })
  await expect(page.locator('.drift-points')).toHaveText('0 pts')
  const time = await page.locator('.drift-stat dd').first().textContent()
  await screenshot(page, out, 'personal-best')
  await tap('drift-prepare')
  await expect(hint.locator('strong')).toHaveText('0 pts')
  await expect(hint.locator('time')).toHaveText(time)
  await tap('car-green')
  await expect(hint).toHaveText('Finish to set a personal best.')
  await tap('close-dialog')
  await open.tap()
  await tap('car-blue')
  await expect(hint.locator('strong')).toHaveText('0 pts')
  await expect(hint.locator('time')).toHaveText(time)
  await expect(controls(page).action('drift-start')).toBeEnabled({ timeout: driveTimeout })
  await screenshot(page, out, 'personal-best-reopened')
}

export async function checkDrift(page, out) {
  try {
    await exerciseDrift(page, out)
  } catch (error) {
    await screenshot(page, out, 'drift-failed')
    throw error
  }
}

async function exerciseDrift(page, out) {
  const { action, tap } = controls(page)
  await createDriftCourse(page, tap)
  const editor = await drawCircuit(page, out, tap)
  await saveCourse(page, tap, 'Harbor Loop')
  await screenshot(page, out, 'saved-editor')

  await openSavedCourse(page, out, tap)
  const map = await tuneGreen(page, out, tap)
  await expect(editor).toBeVisible()
  await openSavedCourse(page, out, tap)
  await expect(page.locator('.drift-solo .modal-subtitle')).toContainText('3 laps · 38 s')
  await tap('car-green')
  await screenshot(page, out, 'solo')
  await action('drift-start').tap()
  const stepsPastDeadline = 3
  await advanceRun(page, stepsPastDeadline)
  await expect(page.locator('.drift-points')).toHaveText('DNF', { timeout: driveTimeout })
  await screenshot(page, out, 'timeout')
  await tap('drift-retry')
  await page.locator('.drift-score:visible').first().waitFor({ timeout: driveTimeout })
  await tap('pause')
  await expect(page.locator('.pause-modal .modal-title')).toHaveText('Drift paused')
  await tap('abandon-race')
  await expect(page.locator('.drift-solo .modal-title')).toHaveText('Harbor Loop')
  await expect(action('drift-tune')).toHaveText('Tune Green')
  assert.ok(await map(), 'Solo course map should still render after retry and quit')
  await checkPersonalBest(page, out, tap)
  console.log('Non-admin Drift passed. Checked expansion, paint, zones, props, garage, timeout, retry, quit and a Solo best across car changes and reopening.')
}
