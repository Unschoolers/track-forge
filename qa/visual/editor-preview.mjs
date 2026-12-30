import assert from 'node:assert/strict'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { enterTrackForge, openTrackCreator } from '../enter-game.mjs'
import { advanceCountdown } from '../browser/advance-countdown.mjs'
import { readSavedTracks } from '../browser/saved-tracks.mjs'
import { circuitStrokes, drawStroke, tapCanvas } from './editor-preview-gestures.mjs'
import { launchFromRoad, readDraftRoute } from './editor-test-drive-gestures.mjs'
import { assertRoadAppearanceRestored, readRoadColors } from './editor-road-appearance.mjs'

const HALF = .5
const RACING_SECONDS = 1.25
const LANDSCAPE_ZOOM_STEPS = 3
const SHORT_VIEWPORT = 700
const SNAPSHOT = () => window.__trackForgeQa.snapshot()
const EDITOR = () => window.__trackForgeQa.snapshot().editor
const action = (page, name) => page.locator(`[data-action="${name}"]`)
const named = (page, name) => page.getByRole('button', { name, exact: true })
const activate = (control, input) => input === 'touch' ? control.tap() : control.click()

async function openBlankTrack(page, options) {
  await page.goto(new URL('?qa', options.url).href)
  await enterTrackForge(page)
  await openTrackCreator(page)
  await page.getByRole('button', { name: /new track/i }).click()
  await expect(action(page, 'kind-circuit')).toHaveAttribute('aria-pressed', 'true')
  await activate(action(page, 'create-draft'), options.input)
  await page.locator('[data-screen="editor"]').waitFor()
  if ((await page.evaluate(EDITOR)).environmentId !== options.editor) {
    await action(page, 'editor-menu').click()
    await page.getByRole('combobox', { name: 'Environment' }).selectOption(options.editor)
    await named(page.locator('.editor-menu-modal'), 'Back').click()
  }
  await action(page, `surface-${options.surface}`).click()
  // Give a thumb-drawn hairpin enough space for both lanes on a short phone.
  if (options.viewport.height < SHORT_VIEWPORT) {
    for (let step = 0; step < LANDSCAPE_ZOOM_STEPS; step++) {
      await page.locator('.editor-view-summary').click()
      await action(page, 'zoom-out').click()
    }
  }
  const state = await page.evaluate(EDITOR)
  assert.equal(state.environmentId, options.editor)
  assert.equal(state.points, 0)
  return state.history
}

async function saveFrame(page, options, name) {
  // Let Phaser commit the new geometry and paint the refreshed road texture.
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  return page.screenshot({ path: join(options.output, `${name}.png`), animations: 'disabled', scale: 'css' })
}

async function drawCommittedStroke(page, options, stroke, history) {
  await drawStroke(page, options.input, stroke)
  await expect.poll(() => page.evaluate(EDITOR)).toMatchObject({ history, gestureActive: false })
}

async function drawCircuit(page, options, history) {
  const strokes = circuitStrokes(options.viewport)
  for (const [index, stroke] of strokes.entries()) {
    await drawCommittedStroke(page, options, stroke, history + index + 1)
    await saveFrame(page, options, index ? 'circuit' : 'first-turn')
  }
  const draft = await page.evaluate(EDITOR)
  const { controlPoints, recoveryCheckpoints } = draft
  assert.ok(controlPoints.length && recoveryCheckpoints.length, 'A new circuit needs road and automatic checkpoints')
  const first = controlPoints[0]
  const last = controlPoints.at(-1)
  assert.equal(first.x, last.x, 'Second swipe did not close the circuit on X')
  assert.equal(first.y, last.y, 'Second swipe did not close the circuit on Y')
  await action(page, 'undo').click()
  assert.ok((await page.evaluate(EDITOR)).points < draft.points, 'One undo should remove the second stroke')
  await action(page, 'redo').click()
  const restored = await page.evaluate(EDITOR)
  assert.deepEqual(restored.controlPoints, controlPoints)
  assert.deepEqual(restored.recoveryCheckpoints, recoveryCheckpoints)
  return draft
}

async function placeSelectedProp(page, options, kind) {
  await tapCanvas(page, options.input, { x: options.viewport.width * HALF, y: options.viewport.height * HALF })
  await expect.poll(async () => (await page.evaluate(EDITOR)).scenery[0]?.kind).toBe(kind)
}

async function checkPalette(page, options) {
  await action(page, 'swap-road-props').click()
  const picks = page.locator('[data-scenery-kind]')
  const kinds = await picks.evaluateAll(controls => controls.map(button => button.dataset.sceneryKind))
  assert.ok(kinds.includes('erase-scenery'))
  const props = kinds.filter(kind => kind !== 'tree' && kind !== 'erase-scenery')
  assert.ok(props.length > 1)
  for (const kind of kinds) {
    const choice = page.locator(`[data-scenery-kind="${kind}"]`)
    await choice.click()
    await expect(choice).toHaveAttribute('aria-pressed', 'true')
  }
  const kind = props[1]
  await page.locator(`[data-scenery-kind="${kind}"]`).click()
  await placeSelectedProp(page, options, kind)
  await saveFrame(page, options, 'props')
  return kinds
}

async function driveDraft(page, options, prepareRace) {
  const name = 'Preview circuit'
  await action(page, 'editor-race').click()
  await action(page, 'editor-exit-save').click()
  await page.getByRole('textbox').last().fill(name)
  await named(page, 'SAVE').click()
  await named(page, `Race ${name}`).click()
  const drive = await prepareRace(page, name, { seconds: RACING_SECONDS })
  await named(page, 'Start Race').click()
  await page.locator('[data-screen="race"]').waitFor()
  await advanceCountdown(page)
  const race = await drive()
  await expect(page.getByRole('dialog', { name: 'Race paused', exact: true })).toHaveCount(0)
  await saveFrame(page, options, 'final')
  return race
}

async function drawTestDriveDraft(page, options, history) {
  const closed = options.testDrive === 'closed'
  const strokes = circuitStrokes(options.viewport)
  for (const [index, stroke] of (closed ? strokes : strokes.slice(0, 1)).entries()) {
    await drawCommittedStroke(page, options, stroke, history + index + 1)
  }
  const { controlPoints } = await page.evaluate(EDITOR)
  assert.ok(controlPoints.length > 1, 'The editor did not commit the road')
  const first = controlPoints[0]
  const last = controlPoints.at(-1)
  assert.equal(first.x === last.x && first.y === last.y, closed, 'Drawn road has the wrong closure')

  // Short layouts already zoomed out to make room for drawing the track.
  if (options.viewport.height >= SHORT_VIEWPORT) {
    await activate(page.locator('.editor-view-summary'), options.input)
    await activate(action(page, 'zoom-out'), options.input)
  }
  await activate(action(page, 'swap-road-props'), options.input)
  const brush = page.locator('[data-scenery-kind]:not([data-scenery-kind="tree"], [data-scenery-kind="erase-scenery"])').first()
  const kind = await brush.getAttribute('data-scenery-kind')
  assert.ok(kind, 'The test drive fixture needs a scenery brush')
  await activate(brush, options.input)
  await placeSelectedProp(page, options, kind)
  return kind
}

function readEditorReviewState(page) {
  return page.evaluate(() => {
    const { editor, camera } = window.__trackForgeQa.snapshot()
    const activeTool = document.querySelector('[data-screen="editor"] [data-tool][aria-pressed="true"]')?.dataset.tool
    const activeBrush = document.querySelector('[data-scenery-kind][aria-pressed="true"]')?.dataset.sceneryKind
    return { editor, camera, activeTool, activeBrush }
  })
}

async function waitForTestDrive(page) {
  try {
    await expect(page.locator('[data-screen="race"]')).toBeVisible()
  } catch (error) {
    if (page.isClosed()) throw error
    const status = page.locator('[data-screen="editor"] [role="status"]')
    const messages = await status.allTextContents().catch(reason => {
      console.warn(`Could not read the editor status: ${reason.message}`)
      return []
    })
    const message = messages.map(text => text.trim()).filter(Boolean).join(' · ')
    if (message) throw new Error(`Test Drive stayed in the editor. ${message}`, { cause: error })
    throw error
  }
}

function checkPlacement(started, placement, route) {
  if (!placement) return
  const { player, phase } = started
  const displacement = Math.hypot(player.x - placement.x, player.y - placement.y)
  if (phase === 'countdown') {
    expect(displacement).toBeCloseTo(0)
    expect(player.pathIndex).toBe(placement.index)
  } else assert.ok(displacement < route.roadHalfWidth, 'The run did not start at the previewed road point')
  const angle = player.angle - placement.angle
  expect(Math.atan2(Math.sin(angle), Math.cos(angle))).toBeCloseTo(0)
}

async function captureLiveTestDrive(page, options, launch, route, drive) {
  let placement
  if (options.launch === 'drag') {
    placement = await launchFromRoad(page, options, launch, route, () => saveFrame(page, options, 'start-preview'))
  } else await activate(launch, options.input)
  await waitForTestDrive(page)
  await expect(page.getByRole('dialog', { name: 'Race setup', exact: true })).toHaveCount(0)
  const { race: started } = await page.evaluate(SNAPSHOT)
  expect(started).toMatchObject({ setup: { editorTestDrive: true, mode: 'time-trial', laps: 1 }, vehicleCount: 1 })
  checkPlacement(started, placement, route)
  await advanceCountdown(page)
  const { race, stats } = await drive(page, route, { seconds: RACING_SECONDS })
  const { player } = race
  assert.ok(player.speed > 0 && (player.x !== started.player.x || player.y !== started.player.y), 'The car did not move in real time')
  const sample = route.points[player.pathIndex]
  assert.ok(sample && Math.hypot(player.x - sample.x, player.y - sample.y) <= route.roadHalfWidth, 'The car left the road before the capture')
  await saveFrame(page, options, 'final')
  return { elapsed: race.elapsed, surface: player.surface, speed: player.speed, ...stats, placement }
}

async function captureTestDrive(page, options, history, drive) {
  const launch = action(page, 'editor-test-drive')
  await expect(launch).toBeDisabled()
  const savedBefore = await readSavedTracks(page)
  const brush = await drawTestDriveDraft(page, options, history)
  await expect(launch).toBeEnabled()
  const draftFrame = await saveFrame(page, options, 'draft')
  const before = await readEditorReviewState(page)
  expect(before).toMatchObject({ camera: { zoom: expect.any(Number) }, activeTool: 'tree', activeBrush: brush })
  const route = await readDraftRoute(page, options)
  const roadColors = await readRoadColors(page, draftFrame, route.roadProbes)

  const race = await captureLiveTestDrive(page, options, launch, route, drive)
  await activate(action(page, 'test-drive-edit'), options.input)
  await expect(page.locator('[data-screen="editor"]')).toBeVisible()
  await expect.poll(() => readEditorReviewState(page)).toEqual(before)
  const returnFrame = await saveFrame(page, options, 'return-to-editor')
  await expect(page.getByRole('dialog', { name: 'Unsaved track changes', exact: true })).toHaveCount(0)
  assertRoadAppearanceRestored(roadColors, await readRoadColors(page, returnFrame, route.roadProbes))
  assert.deepEqual(await readSavedTracks(page), savedBefore, 'Test Drive changed the saved track library')

  await activate(action(page, 'undo'), options.input)
  await expect.poll(() => page.evaluate(EDITOR)).toMatchObject({ scenery: [], controlPoints: before.editor.controlPoints })
  await activate(action(page, 'redo'), options.input)
  await expect.poll(() => page.evaluate(EDITOR)).toEqual(before.editor)
  return { testDrive: options.testDrive, launch: options.launch, points: before.editor.points, checkpoints: before.editor.recoveryCheckpoints, race }
}

export async function captureEditor(page, options, prepareRace, drive) {
  const history = await openBlankTrack(page, options)
  const scenario = { editor: options.editor, surface: options.surface, input: options.input, viewport: options.viewport }
  if (options.testDrive) return { ...scenario, ...await captureTestDrive(page, options, history, drive) }
  await saveFrame(page, options, 'blank')
  const draft = await drawCircuit(page, options, history)
  const choices = await checkPalette(page, options)
  const race = await driveDraft(page, options, prepareRace)
  return { ...scenario, points: draft.points, checkpoints: draft.recoveryCheckpoints, choices, race }
}
