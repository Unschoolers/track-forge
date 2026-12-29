import { withVisualResources } from './resource-guard.mjs'
import { chromium } from '@playwright/test'
import { mkdir, writeFile } from 'node:fs/promises'
import { enterTrackForge } from '../enter-game.mjs'
import { selectRaceLighting } from '../browser/race-lighting.mjs'
import { selectRaceMode } from '../browser/race-choice.mjs'

const output = 'race-sun-capture'
await withVisualResources(output, async () => {
  await mkdir(output, { recursive: true })
  const browser = await chromium.launch({ args: ['--enable-unsafe-swiftshader', '--use-angle=swiftshader'] })
  try {
    for (const [name, search] of [['baseline', '?qa&raceSun=0'], ['normal-mapped', '?qa']]) {
      await captureRaceSun(browser, name, search)
    }
  } finally {
    await browser.close()
  }
})

async function captureRaceSun(browser, name, search) {
  const context = await browser.newContext({ viewport: { width: 1100, height: 620 }, deviceScaleFactor: 1 })
  const page = await context.newPage()
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  try {
    await page.goto(`http://127.0.0.1:4174/${search}`)
    await enterTrackForge(page)
    await page.getByRole('button', { name: 'Race', exact: true }).click()
    await page.getByRole('button', { name: 'Race Harbor Grid', exact: true }).click()
    await selectRaceLighting(page, 'day')
    await selectRaceMode(page, 'normal')
    await page.getByRole('button', { name: 'Start Race', exact: true }).click()
    await page.locator('[data-screen="race"]').waitFor()
    await page.waitForFunction(() => window.__trackForgeQa.snapshot().race?.phase === 'running', null, { timeout: 45000 })
    await page.evaluate(() => window.__trackForgeQa.pauseRace())
    await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
    await page.locator('#game-container canvas').screenshot({ path: `${output}/${name}.png`, scale: 'css' })
    await writeFile(`${output}/${name}.json`, JSON.stringify({ race: await page.evaluate(() => window.__trackForgeQa.snapshot().race), errors }, null, 2))
    if (errors.length) throw new Error(errors.join('\n'))
  } catch (error) {
    await page.screenshot({ path: `${output}/${name}-error.png` })
    throw error
  } finally {
    await context.close()
  }
}
