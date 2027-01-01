import { readFile } from 'node:fs/promises'
import { expect, test } from '@playwright/test'
import { readSavedTracks } from './saved-tracks.mjs'
import { enterTrackForge } from '../enter-game.mjs'
import { selectRaceLaps } from './race-choice.mjs'
import { seedOwnedTrack, OWNED_TRACK_NAME } from './owned-track.mjs'

// Real file sharing, import and race setup are independent of physical pixel density.
test.use({ deviceScaleFactor: 1 })

async function setupRace(page) {
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await page.getByRole('button', { name: `Race ${OWNED_TRACK_NAME}`, exact: true }).click()
}

test('shares a saved creator ghost and opens the imported challenge with its lap count', async ({ page }) => {
  await seedOwnedTrack(page)
  await page.addInitScript(() => Object.defineProperty(navigator, 'canShare', { value: () => false }))
  await page.goto('/?qa')
  await enterTrackForge(page)
  const savedTrack = (await readSavedTracks(page))[0]
  await page.evaluate(track => {
    const key = [track.id, track.updatedAt, 0, 'forward', 'blue', 1].join('|')
    const { x, y } = track.points[0]
    localStorage.setItem('trackforge-ghost-runs-v2', JSON.stringify({ [key]: {
      car: 'blue', time: 31.5,
      frames: [0, 31.5].map(t => ({ t, x: x + t, y, angle: 0, z: 0, structureRunId: null })),
    } }))
  }, savedTrack)
  await page.reload()
  await enterTrackForge(page)
  await setupRace(page)
  await selectRaceLaps(page, 1)
  await page.getByRole('dialog', { name: 'Race setup' }).getByRole('button', { name: 'Back', exact: true }).click()
  const garage = page.getByRole('dialog', { name: 'Choose a track' })
  await expect(garage).toBeVisible()
  await garage.locator('.track-card-overflow summary').click()
  await garage.getByRole('button', { name: `Share ${OWNED_TRACK_NAME}`, exact: true }).click()
  const share = page.getByRole('dialog', { name: 'Share track' })
  const exportTrack = share.getByRole('button', { name: /^Export track/ })
  await expect(exportTrack).toBeVisible()
  const [downloaded] = await Promise.all([
    page.waitForEvent('download'),
    exportTrack.click(),
  ])
  expect(downloaded.suggestedFilename()).toMatch(/\.trackforge$/)
  const challengeContent = await readFile(await downloaded.path(), 'utf8')
  const challenge = JSON.parse(challengeContent)
  expect(challenge.format).toBe('trackforge-track')
  expect(challenge.formatVersion).toBe(2)
  expect(challenge.track.name).toBe(OWNED_TRACK_NAME)
  expect(challenge.track.points.length).toBeGreaterThan(8)
  expect(challenge.track.terrain).toBeDefined()
  expect(challenge.signature).toMatchObject({ algorithm: 'ECDSA-P256-SHA256' })
  expect(challenge.track.creatorChallenge).toMatchObject({ car: 'blue', time: 31.5, laps: 1 })
  await garage.locator('input[type="file"]').setInputFiles({
    name: `${OWNED_TRACK_NAME}.trackforge.json`, mimeType: 'application/json',
    buffer: Buffer.from(challengeContent),
  })
  await expect(page.getByRole('dialog', { name: 'Race setup' })).toBeVisible()
  const creator = page.getByRole('button', { name: /Beat Creator/ })
  await expect(creator).toBeVisible()
  await expect(creator).toContainText('Sport coupe · 1 lap')
  await expect(creator).toContainText('00:31.500')
  await expect(creator).toHaveAttribute('aria-pressed', 'false')
  await page.reload()
  await enterTrackForge(page)
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  await garage.getByRole('button', { name: `Race ${OWNED_TRACK_NAME} (2)`, exact: true }).click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  await selectRaceLaps(page, 2)
  await expect(setup.locator('[data-race-laps]')).toHaveAttribute('data-race-laps', '2')
  await setup.locator('[data-car="red"]').click()
  await expect(creator).toContainText('Sport coupe · 1 lap')
  await expect(creator).toHaveAttribute('aria-pressed', 'false')
  await creator.click()
  await expect(creator).toHaveAttribute('aria-pressed', 'true')
  await expect(setup.locator('[data-race-laps]')).toHaveAttribute('data-race-laps', '1')
  await setup.getByRole('button', { name: 'Race Creator', exact: true }).click()
  await expect(page.getByText('GHOST TARGET', { exact: true })).toBeVisible()
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.setup))
    .toMatchObject({ mode: 'ghost', car: 'red', laps: 1, ghostOpponent: 'creator' })
  await expect.poll(() => page.evaluate(() => window.__trackForgeQa.snapshot().race?.ghostVisible)).toBe(true)
})
