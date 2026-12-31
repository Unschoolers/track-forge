import assert from 'node:assert/strict'
import { fileURLToPath } from 'node:url'
import { chromium, expect } from '@playwright/test'
import { createServer } from 'vite'
import browserGame from '../../config/browser-game.json' with { type: 'json' }
import { visualCacheDirectory, withVisualResources } from './resource-guard.mjs'

const repo = fileURLToPath(new URL('../../', import.meta.url))
const gameOrigin = browserGame.origin
const loopback = '127.0.0.1'
const startupTimeout = 60_000
const signInTimeout = 45_000
const interactionTimeout = 35_000
const accessTokenLifetimeMs = 3_600_000
const sessionIdLength = 32
const tokenSecretLength = 43
const noContent = 204
const notFound = 404
const fixture = {
  userId: '1001', accountKind: 'registered', name: 'QA Owner', ownerPremium: true,
  email: 'owner@example.invalid', challengeId: 'local-owner-smoke', code: '123456',
  accessToken: `tf1a.${'a'.repeat(sessionIdLength)}.${'b'.repeat(tokenSecretLength)}`,
  refreshToken: `tf1r.${'a'.repeat(sessionIdLength)}.${'c'.repeat(tokenSecretLength)}`,
}
const authenticatedEndpoints = new Set(['session', 'inventory', 'profile/name/ensure', 'profile/name'])
const requiredRequests = ['POST auth/email/start', 'POST auth/email/verify', 'GET session', 'GET inventory']

function fixtureResponse(route, endpoint, { progress, traffic, owner }) {
  const request = route.request()
  const method = request.method()
  const headers = {
    'access-control-allow-origin': gameOrigin,
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': request.headers()['access-control-request-headers'] ?? '*',
  }
  if (method === 'OPTIONS') return route.fulfill({ status: noContent, headers })
  traffic.add(`${method} ${endpoint}`)

  const { userId, accountKind, ownerPremium, accessToken, refreshToken } = fixture
  const account = { userId, accountKind, ...(owner ? { ownerPremium } : {}) }
  const json = body => route.fulfill({ headers, json: body })
  if (authenticatedEndpoints.has(endpoint)) assert.equal(request.headers().authorization, `Bearer ${accessToken}`)
  switch (endpoint) {
    case 'auth/email/start':
      assert.equal(method, 'POST')
      assert.equal(request.postDataJSON().email, fixture.email)
      return json({ challengeId: fixture.challengeId })
    case 'auth/email/verify':
      assert.equal(method, 'POST')
      assert.equal(request.postDataJSON().challengeId, fixture.challengeId)
      assert.equal(request.postDataJSON().code, fixture.code)
      return json({ userId, accountKind, accessToken, refreshToken, accessExpiresAt: Date.now() + accessTokenLifetimeMs })
    case 'session': return json({ ...account, authOnly: true, inventoryEnabled: true, progress: null })
    case 'inventory': return json({ ...account, progress })
    case 'profile/name/ensure':
    case 'profile/name': return json({ name: fixture.name })
    default:
      if (endpoint.startsWith('racer-personality/')) {
        return json({ id: endpoint.split('/').at(-1), revision: 0, personality: null })
      }
      return route.fulfill({ status: notFound, headers, json: { error: 'Unavailable in the local owner fixture.' } })
  }
}

async function serveLocalGame(route, url, origin) {
  // Serve the standalone game origin from Vite. Prevent fetch from following redirects.
  const local = new URL(origin)
  local.pathname = url.pathname
  local.search = url.search
  const response = await fetch(local, { redirect: 'error' })
  const headers = Object.fromEntries(response.headers)
  delete headers['content-encoding']
  delete headers['content-length']
  await route.fulfill({ status: response.status, headers, body: Buffer.from(await response.arrayBuffer()) })
}

async function routeLocalGame(context, { origin, api, progress, traffic, owner }) {
  await context.routeWebSocket('**/*', socket => socket.send(JSON.stringify({ type: 'connected' })))
  await context.route('**/*', route => {
    const url = new URL(route.request().url())
    if (url.origin === gameOrigin) return serveLocalGame(route, url, origin)
    if (url.origin === api.origin && url.pathname.startsWith(api.pathname)) {
      return fixtureResponse(route, url.pathname.slice(api.pathname.length), { progress, traffic, owner })
    }
    return route.abort('blockedbyclient')
  })
}

async function seenPromotionEntries(server, progress, now, today) {
  const [{ configurePromotionHistory, promotionHistory }, { playerSeasonPasses }, { isForgeActive }] = await Promise.all([
    server.ssrLoadModule('/src/infrastructure/storage/promotionHistory.ts'),
    server.ssrLoadModule('/src/application/progression/playerSeasonPasses.ts'),
    server.ssrLoadModule('/src/domain/progression/forgePass.ts'),
  ])
  const active = playerSeasonPasses(progress, now).find(({ season }) => isForgeActive(now, season))
  if (!active) return []
  const entries = new Map()
  configurePromotionHistory({
    get: key => entries.get(key) ?? null,
    set: (key, value) => { entries.set(key, value); return true },
    remove: key => entries.delete(key),
  })
  promotionHistory(active.season.id, fixture.userId, today).save(false)
  return [...entries]
}

async function loadFixture(server, promotions) {
  const [{ TRACKFORGE_API_BASE }, { newQuestLedger, periodIds }, { STORAGE_KEYS }] = await Promise.all([
    server.ssrLoadModule('/src/infrastructure/apiBase.ts'),
    server.ssrLoadModule('/src/domain/progression/quests.ts'),
    server.ssrLoadModule('/src/infrastructure/storage/storageKeys.ts'),
  ])
  const now = Date.now()
  const progress = { ledger: newQuestLedger(now), ownedOutfits: [], revision: 1, legacyImported: false }
  const storage = [[STORAGE_KEYS.displayName, fixture.name], [STORAGE_KEYS.graphicsQuality, 'medium']]
  if (promotions === 'seen') storage.push(...await seenPromotionEntries(server, progress, now, periodIds(now).daily))
  return { api: new URL(`${TRACKFORGE_API_BASE}/trackforge/`), progress, storage }
}

async function signIn(page) {
  await page.goto(`${gameOrigin}/?qa`)
  const start = page.getByRole('button', { name: 'Tap to start', exact: true })
  await start.waitFor({ state: 'visible', timeout: startupTimeout })
  await start.evaluate(node => node.click())
  const welcome = page.getByRole('button', { name: 'Continue with email', exact: true })
  await welcome.tap()
  await page.getByRole('textbox', { name: 'Email address', exact: true }).fill(fixture.email)
  await page.getByRole('button', { name: 'Send code', exact: true }).tap()
  await page.getByRole('textbox', { name: '6-digit code', exact: true }).fill(fixture.code)
  await page.getByRole('button', { name: 'Verify code', exact: true }).tap()
  await welcome.waitFor({ state: 'hidden', timeout: signInTimeout })
  await page.locator('[data-screen="home"]').waitFor({ state: 'visible' })
}

async function inspectOwner(browser, settings, promotions, inspect) {
  const context = await browser.newContext({
    viewport: { width: 420, height: 920 }, deviceScaleFactor: 1, hasTouch: true, isMobile: true,
    reducedMotion: 'reduce', serviceWorkers: 'block',
  })
  try {
    const traffic = new Set()
    await routeLocalGame(context, { ...settings, traffic })
    const page = await context.newPage()
    page.setDefaultTimeout(interactionTimeout)
    const pageErrors = []
    page.on('pageerror', error => pageErrors.push(error.message))
    await page.addInitScript(({ origin, storage }) => {
      if (location.origin !== origin) return
      for (const [key, value] of storage) localStorage.setItem(key, value)
    }, { origin: gameOrigin, storage: settings.storage })
    await signIn(page)
    for (const request of requiredRequests) assert(traffic.has(request), `Missing fixture request: ${request}`)
    if (promotions === 'seen') await expect(page.locator('.promotion-modal:visible')).toHaveCount(0)
    const result = await inspect(page)
    assert.deepEqual(pageErrors, [])
    return result
  } finally {
    await context.close()
  }
}

async function runOwnerSession(inspect, promotions, owner) {
  const server = await createServer({
    root: repo, cacheDir: visualCacheDirectory(repo), logLevel: 'error',
    // The standalone sign-in path requires the normal web release metadata.
    define: {
      'import.meta.env.VITE_TRACKFORGE_UPDATE_CHANNEL': JSON.stringify('stable'),
      'import.meta.env.VITE_TRACKFORGE_BUILD_RUN': JSON.stringify('1'),
      'import.meta.env.VITE_TRACKFORGE_BUILD_ATTEMPT': JSON.stringify('1'),
    },
    server: { host: loopback, port: 0, watch: null, hmr: false, ws: false },
  })
  let browser
  try {
    await server.listen()
    const address = new URL(server.resolvedUrls.local[0])
    assert.equal(address.hostname, loopback)
    const settings = await loadFixture(server, promotions)
    browser = await chromium.launch({
      executablePath: process.env.CHROMIUM_PATH ?? process.env.TRACKFORGE_CHROMIUM_EXECUTABLE,
      args: ['--no-sandbox', '--disable-dev-shm-usage', '--no-zygote', '--use-angle=swiftshader',
        '--enable-unsafe-swiftshader', `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${loopback}`],
    })
    return await inspectOwner(browser, { ...settings, origin: address.origin, owner }, promotions, inspect)
  } finally {
    try { await browser?.close() } finally { await server.close() }
  }
}

/** Runs the caller's inspection from Home in a disposable synthetic owner's browser context. */
export async function withOwnerHome(inspect, { out, promotions = 'seen', owner = true }) {
  assert(promotions === 'seen' || promotions === 'normal', 'Unknown owner fixture promotion mode')
  return withVisualResources(out, () => runOwnerSession(inspect, promotions, owner))
}
