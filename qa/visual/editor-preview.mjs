import assert from 'node:assert/strict'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { enterTrackForge, openTrackCreator } from '../enter-game.mjs'
import { advanceCountdown } from '../browser/advance-countdown.mjs'
import { circuitStrokes, drawStroke, tapCanvas } from './editor-preview-gestures.mjs'

const HALF = .5
const RACING_SECONDS = 1.25
const LANDSCAPE_ZOOM_STEPS = 3
const SHORT_VIEWPORT = 700
const EDITOR = () => window.__trackForgeQa.snapshot().editor
const action = (page, name) => page.locator(`[data-action="${name}"]`)
const named = (page, name) => page.getByRole('button', { name, exact: true })

async function openBlankTrack(page, options) {
  await page.goto(new URL('?qa', options.url).href)
  await enterTrackForge(page)
  await openTrackCreator(page)
  await page.getByRole('button', { name: /new track/i }).click()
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
  await page.screenshot({ path: join(options.output, `${name}.png`), animations: 'disabled' })
}

async function drawCircuit(page, options, history) {
  const strokes = circuitStrokes(options.viewport)
  for (const [index, stroke] of strokes.entries()) {
    await drawStroke(page, options.input, stroke)
    await expect.poll(() => page.evaluate(EDITOR)).toMatchObject({ history: history + index + 1, gestureActive: false })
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
  await tapCanvas(page, options.input, { x: options.viewport.width * HALF, y: options.viewport.height * HALF })
  await expect.poll(async () => (await page.evaluate(EDITOR)).scenery[0]?.kind).toBe(kind)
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

export async function captureEditor(page, options, prepareRace) {
  const history = await openBlankTrack(page, options)
  await saveFrame(page, options, 'blank')
  const draft = await drawCircuit(page, options, history)
  const choices = await checkPalette(page, options)
  const race = await driveDraft(page, options, prepareRace)
  return { editor: options.editor, surface: options.surface, input: options.input, viewport: options.viewport,
    points: draft.points, checkpoints: draft.recoveryCheckpoints, choices, race }
}
