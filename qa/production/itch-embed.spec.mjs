import { readFile } from 'node:fs/promises'
import { resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from '@playwright/test'

const itchPage = 'https://unschoolers.itch.io/wheeligans'
const embedOrigin = 'https://html-classic.itch.zone'
const embedPath = '/html/wheeligans-qa/'
const dist = fileURLToPath(new URL('../../dist', import.meta.url))
const { origin: gameOrigin } = JSON.parse(await readFile(new URL('../../config/browser-game.json', import.meta.url), 'utf8'))
const onlinePage = `${gameOrigin}/`

// Simulate the itch page, its cross-origin frame, and the separate sign-in tab.
// Only the build's nested itch paths can read files from dist.
function serveItchFixture(route) {
  const url = new URL(route.request().url())
  if (url.href === itchPage) return route.fulfill({
    contentType: 'text/html',
    body: `<!doctype html><meta name="viewport" content="width=device-width, initial-scale=1">
      <style>html,body,iframe{width:100%;height:100%;margin:0;border:0;display:block}</style>
      <iframe title="Wheeligans" src="${embedOrigin}${embedPath}index.html"></iframe>`,
  })
  if (url.href === onlinePage) return route.fulfill({ contentType: 'text/html', body: '<!doctype html><title>Online game fixture</title>' })
  if (url.origin === embedOrigin && url.pathname.startsWith(embedPath)) {
    const path = resolve(dist, decodeURIComponent(url.pathname.slice(embedPath.length)))
    if (path.startsWith(`${dist}${sep}`)) return route.fulfill({ path })
  }
  return route.abort()
}

test.use({ viewport: { width: 844, height: 390 }, serviceWorkers: 'block' })

test('starts the nested itch game and opens online play separately on touch', async ({ context, page }) => {
  await context.route('**/*', serveItchFixture)
  await page.goto(itchPage)
  const game = page.frameLocator('iframe[title="Wheeligans"]')
  await expect.poll(() => game.locator('#title-artwork').evaluate(image => image.naturalWidth)).toBeGreaterThan(0)
  await game.getByRole('button', { name: /^tap to start$/i }).tap()
  const playerName = game.getByRole('dialog', { name: 'Choose your player name' })
  await expect(playerName).toBeVisible()

  const opened = context.waitForEvent('page')
  await playerName.getByRole('button', { name: 'Play online', exact: true }).tap()
  const onlineTab = await opened
  await expect(onlineTab).toHaveURL(onlinePage)
  await expect(onlineTab).toHaveTitle('Online game fixture')
  expect(await onlineTab.evaluate(() => ({ hasOpener: window.opener !== null, referrer: document.referrer })))
    .toEqual({ hasOpener: false, referrer: '' })
  await onlineTab.close()

  await playerName.getByRole('textbox', { name: 'PLAYER NAME' }).fill('Itch QA')
  await playerName.getByRole('button', { name: "LET'S RACE" }).tap()
  await game.getByRole('button', { name: 'Profile · Itch QA' }).tap()
  const options = game.getByRole('dialog', { name: 'Options' })
  await expect(options.getByRole('button', { name: 'Play online', exact: true })).toBeVisible()
  await expect(options.getByRole('button', { name: 'Account actions' })).toHaveCount(0)
  await expect(options.getByRole('button', { name: 'Continue with email' })).toHaveCount(0)
})
