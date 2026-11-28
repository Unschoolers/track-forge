import { expect, test } from '@playwright/test'
import { enterTrackForge } from '../enter-game.mjs'
import { EDITOR_FIXTURE_NAME, seedEditorFixture } from './editor-fixture.mjs'
import { readSavedTracks } from './saved-tracks.mjs'
import { contact, releaseTouches, touch } from './touch.mjs'

test('mobile touch paints and saves both terrain levels', async ({ page, context }) => {
  await seedEditorFixture(page)
  await page.goto('/?qa')
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Track editor', exact: true }).click()
  await page.getByRole('button', { name: 'Edit ' + EDITOR_FIXTURE_NAME, exact: true }).click()

  const editor = page.locator('[data-screen="editor"]')
  await editor.locator('summary.editor-toolbox-summary').click()
  await editor.getByRole('button', { name: 'Paint terrain' }).click()
  const canvas = await page.locator('canvas').boundingBox()
  if (!canvas) throw new Error('Editor canvas is missing')
  const history = await page.evaluate(() => window.__trackForgeQa.snapshot().editor.history)
  const pointer = await context.newCDPSession(page)
  await editor.getByRole('button', { name: 'Paint terrain at absolute level 1' }).click()
  await editor.getByRole('button', { name: '160 world-unit brush radius' }).click()
  await touch(pointer, 'touchStart', [contact(1, canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5)])
  await releaseTouches(pointer)
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().editor.history)).toBe(history + 1)

  const levelTwo = editor.getByRole('button', { name: 'Paint terrain at absolute level 2' })
  await levelTwo.click()
  await expect(levelTwo).toHaveAttribute('aria-pressed', 'true')
  await editor.getByRole('button', { name: '48 world-unit brush radius' }).click()
  await touch(pointer, 'touchStart', [contact(1, canvas.x + canvas.width * 0.5, canvas.y + canvas.height * 0.5)])
  await releaseTouches(pointer)
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().editor.history)).toBe(history + 2)

  await editor.getByRole('button', { name: 'Save track' }).click()
  await expect.poll(async () => (await readSavedTracks(page))
    .find(saved => saved.name === EDITOR_FIXTURE_NAME)?.terrain.cells
    .some(cell => cell.kind === 'hill' && cell.level === 2)).toBe(true)
  expect((await readSavedTracks(page)).find(saved => saved.name === EDITOR_FIXTURE_NAME)?.terrain.cells
    .some(cell => cell.kind === 'hill' && cell.level === undefined)).toBe(true)
})
