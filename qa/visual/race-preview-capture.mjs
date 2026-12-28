import { createHash } from 'node:crypto'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { expect } from '@playwright/test'
import { captureEditor } from './editor-preview.mjs'
import { enterTrackForge } from '../enter-game.mjs'
import { readSavedTracks } from '../browser/saved-tracks.mjs'
import { selectRaceLighting } from '../browser/race-lighting.mjs'
import { selectRaceMode } from '../browser/race-choice.mjs'

const DRIVE_TIMEOUT_MS = 230_000
const POLL_MS = 25
const EDITOR_TIMEOUT_MS = 180_000
const SOFTWARE_EDITOR_TIMEOUT_MS = 300_000
const FAILURE_SCREENSHOT_TIMEOUT_MS = 5_000
const RACE_LOAD_TIMEOUT_MS = 90_000
const FRAME_FILENAME_DIGITS = 4
const PATH_SAMPLE_SPACING = 6
const MAX_LOOKAHEAD = 20
const MIN_LOOKAHEAD = 10
const STEERING_DEAD_ZONE = .08
const BRAKE_ANGLE = .25
const BRAKE_SPEED = 140
const GRID_APPROACH_DISTANCE = 65
const FINISH_CLEARANCE = 90
const GRID_APPROACH_SECONDS = 1.5
const MIN_ROUTE_POINTS = 2
const WEATHER_MODES = 3
const GRID_CAR_COUNT = 4
const BASE_LOOKAHEAD_DISTANCE = 55
const SPEED_LOOKAHEAD_FACTOR = .16
const TARGET_TOLERANCE = 160
const STEER_KEYS = { '-1': 'ArrowLeft', '1': 'ArrowRight' }
const SNAPSHOT = () => window.__trackForgeQa.snapshot()

async function installPreviewEnvironment(context, options) {
  const origin = new URL(options.url).origin
  await context.route('**/*', route => {
    const requestUrl = new URL(route.request().url())
    const external = ['http:', 'https:'].includes(requestUrl.protocol) && requestUrl.origin !== origin
    return external ? route.abort('blockedbyclient') : route.continue()
  })
  await context.addInitScript(({ quality, seed }) => {
    localStorage.setItem('trackforge-graphics-quality', quality)
    localStorage.setItem('trackforge-last-car', 'blue')
    localStorage.setItem('trackforge-difficulty', 'normal')
    localStorage.setItem('trackforge-pedal-mode', 'auto')
    const LCG_MULTIPLIER = 1664525
    const LCG_INCREMENT = 1013904223
    const UINT32_RANGE = 4294967296
    let state = seed
    Math.random = () => {
      state = (Math.imul(state, LCG_MULTIPLIER) + LCG_INCREMENT) >>> 0
      return state / UINT32_RANGE
    }
    document.addEventListener('click', event => {
      if (event.target?.closest?.('[data-action="setup-start"]')) state = seed
    }, true)
  }, { quality: options.quality, seed: options.seed })
}

function captureErrors(page) {
  const errors = []
  page.on('pageerror', error => errors.push(error.message))
  page.on('console', message => {
    if (message.type() === 'error' && /shader|webgl|GL_INVALID/i.test(message.text())) errors.push(message.text())
  })
  return errors
}

async function importPreviewTrack(page, file) {
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a track' })
  await picker.locator('input[type="file"]').setInputFiles(file)
  const editor = page.locator('[data-screen="editor"]')
  await expect(editor).toBeVisible()
  const name = (await editor.locator('.topbar-title').textContent())?.trim()
  if (!name) throw new Error('The imported track has no name')
  // Same real editor repair as the existing browser QA, applied solely to the
  // ephemeral imported copy, e.g. a legacy circuit with a trailing road.
  const repair = editor.getByRole('button', { name: 'Remove extra road', exact: true })
  if (await repair.isVisible()) {
    await repair.click()
    await expect(repair).toHaveCount(0)
    await editor.getByRole('button', { name: 'Save track', exact: true }).click()
    await expect(editor.getByRole('status')).toHaveText('Track saved.')
  }
  await expect.poll(async () => (await readSavedTracks(page)).some(row => row.name === name)).toBe(true)
  return name
}

async function previewGeometry(page, name) {
  const saved = (await readSavedTracks(page)).find(row => row.name === name)
  const geometry = await page.evaluate(async ({ name, saved }) => {
    const { buildTrackGeometry } = await import('/src/domain/track/trackGeometry.ts')
    const { OFFICIAL_COURSES } = await import('/src/domain/track/officialCircuits.ts')
    const { decodeTrack } = await import('/src/domain/track/trackCodec.ts')
    const track = saved ? decodeTrack(saved, 1) : OFFICIAL_COURSES.find(entry => entry.track.name === name)?.track
    if (!track) throw new Error(`Could not find a race-ready course: ${name}`)
    const { path, start } = buildTrackGeometry(track)
    const points = path.points.map(({ x, y, distance, surface }) => ({ x, y, distance, surface }))
    // Include every authored presentation/racing field, excluding mutable
    // library provenance and local import identity.
    const course = {
      points: track.points, trees: track.trees, terrain: track.terrain, splits: track.splits,
      scenery: track.scenery, start: track.start, routeKind: track.routeKind,
      checkpoints: track.recoveryCheckpoints, autoCheckpoints: track.autoCheckpoints,
      environmentId: track.environmentId,
    }
    return { points, totalLength: path.totalLength, closed: path.closed, start, course }
  }, { name, saved })
  if (geometry.points.length < MIN_ROUTE_POINTS || geometry.totalLength <= 0) throw new Error('Course has no usable route')
  const { course, ...path } = geometry
  return {
    ...path,
    fingerprint: createHash('sha256').update(JSON.stringify({ course, path })).digest('hex'),
  }
}

async function beginPreviewRace(page, options) {
  const url = new URL(options.url)
  url.searchParams.set('qa', '')
  if (!(options.workers > 1)) url.searchParams.set('racePerf', '')
  await page.goto(url.href)
  await enterTrackForge(page)
  const name = options.file ? await importPreviewTrack(page, options.file) : options.track
  const path = await previewGeometry(page, name)
  await page.getByRole('button', { name: 'Race', exact: true }).click()
  const picker = page.getByRole('dialog', { name: 'Choose a track' })
  const raceButton = picker.getByRole('button', { name: `Race ${name}`, exact: true })
  await expect(raceButton).toBeVisible()
  if (await raceButton.isDisabled()) {
    const reason = await raceButton.locator('.track-card-unavailable').textContent()
    throw new Error(`Course "${name}" is not race-ready: ${reason}`)
  }
  await raceButton.click()
  const setup = page.getByRole('dialog', { name: 'Race setup' })
  await selectRaceLighting(page, options.lighting)
  await selectRaceMode(page, 'normal')
  const weather = setup.locator('[data-action="weather-toggle"]')
  for (let attempt = 0; attempt < WEATHER_MODES && await weather.getAttribute('data-weather') !== options.weather; attempt++) await weather.click()
  await expect(weather).toHaveAttribute('data-weather', options.weather)
  return { name, path, setup }
}

function scenarioFor(options, { name, path }) {
  return {
    track: name, trackFingerprint: path.fingerprint, lighting: options.lighting,
    weather: options.weather, quality: options.quality, seed: options.seed,
    viewport: options.viewport, seconds: options.seconds, progress: options.progress ?? null,
  }
}

function assertMatchedScenario(scenario, baseline) {
  if (!baseline) return
  if (baseline.schemaVersion !== 1 || !baseline.result?.targetReached) throw new Error('Baseline is not a completed preview')
  for (const [name, value] of Object.entries(scenario)) {
    if (JSON.stringify(value) !== JSON.stringify(baseline.scenario?.[name])) throw new Error(`Baseline scenario mismatch: ${name}`)
  }
}

function wrap(value, period) {
  return ((value % period) + period) % period
}

export function steeringFor(race, path) {
  if (race?.phase !== 'running' || !race.player) return { steer: 0, brake: false }
  const car = race.player
  const count = path.points.length
  const ahead = Math.max(MIN_LOOKAHEAD, Math.min(MAX_LOOKAHEAD, Math.round((BASE_LOOKAHEAD_DISTANCE + car.speed * SPEED_LOOKAHEAD_FACTOR) / PATH_SAMPLE_SPACING)))
  const next = car.pathIndex + ahead * (path.start.reversed ? -1 : 1)
  const target = path.points[path.closed ? wrap(next, count) : Math.min(count - 1, Math.max(0, next))]
  const direction = Math.atan2(target.y - car.y, target.x - car.x)
  const error = Math.atan2(Math.sin(direction - car.angle), Math.cos(direction - car.angle))
  return {
    steer: error < -STEERING_DEAD_ZONE ? -1 : error > STEERING_DEAD_ZONE ? 1 : 0,
    brake: Math.abs(error) > BRAKE_ANGLE && car.speed > BRAKE_SPEED,
  }
}

function routeDistance(path, index) {
  const distance = (path.points[index].distance - path.start.distance) * (path.start.reversed ? -1 : 1)
  return path.closed ? wrap(distance, path.totalLength) : Math.max(0, distance)
}

function targetFor(options, path) {
  const baseline = options.baseline?.result
  if (baseline) {
    if (!path.points[baseline.pathIndex]) throw new Error('Invalid baseline path index')
    return { index: baseline.pathIndex, lap: baseline.lap ?? 0, distance: playerRouteDistance(path, { elapsed: baseline.elapsed, player: baseline }) }
  }
  if (options.progress == null) return { seconds: options.seconds }
  return { distance: Math.min(path.totalLength * options.progress, Math.max(0, path.totalLength - FINISH_CLEARANCE)), lap: 0 }
}

function playerRouteDistance(path, race) {
  const { player } = race
  const distance = routeDistance(path, player.pathIndex)
  // Cars on the grid can start behind the gate, which wraps a closed route to
  // almost 100%. Avoid treating the initial approach as a completed lap.
  return path.closed && player.lap === 0 && race.elapsed < GRID_APPROACH_SECONDS && distance > path.totalLength - GRID_APPROACH_DISTANCE
    ? distance - path.totalLength : distance
}

export function targetReached(race, path, target) {
  if (race?.phase !== 'running' || !race.player) return false
  if (target.seconds !== undefined) return race.elapsed >= target.seconds
  const car = race.player
  if (car.lap !== target.lap) return false
  const distance = playerRouteDistance(path, race)
  if (distance < target.distance || distance > target.distance + TARGET_TOLERANCE) return false
  return target.index === undefined || Math.hypot(car.x - path.points[target.index].x, car.y - path.points[target.index].y) <= TARGET_TOLERANCE
}

async function updateKeys(page, controls, current, next) {
  if (current.steer !== next.steer || (next.steer && Math.sign(controls.steering) !== next.steer)) {
    if (current.steer) await page.keyboard.up(STEER_KEYS[current.steer])
    if (next.steer) await page.keyboard.down(STEER_KEYS[next.steer])
  }
  if (current.brake !== next.brake || (next.brake && !controls.braking)) {
    if (current.brake) await page.keyboard.up('ArrowDown')
    if (next.brake) await page.keyboard.down('ArrowDown')
  }
  return next
}

function countSample(stats, { race, controls }) {
  if (race?.phase !== 'running') return
  stats.runningSamples += 1
  stats.streetSamples += Number(race.player?.surface === 'street')
  stats.steerSamples += Number(controls.steering !== 0)
  stats.brakeSamples += Number(Boolean(controls.braking))
}

async function drivePreview(page, path, target) {
  const deadline = Date.now() + DRIVE_TIMEOUT_MS
  const stats = { runningSamples: 0, streetSamples: 0, steerSamples: 0, brakeSamples: 0 }
  let keys = { steer: 0, brake: false }
  try {
    while (Date.now() < deadline) {
      const state = await page.evaluate(SNAPSHOT)
      countSample(stats, state)
      if (targetReached(state.race, path, target)) {
        // The QA bridge pauses the session without opening the app's pause dialog.
        await page.evaluate(() => window.__trackForgeQa.pauseRace())
        return stats
      }
      if (state.race?.phase === 'finished') throw new Error('Race finished before reaching the preview target')
      keys = await updateKeys(page, state.controls, keys, steeringFor(state.race, path))
      await new Promise(resolve => setTimeout(resolve, POLL_MS))
    }
    throw new Error('Race preview target was not reached in time')
  } finally {
    if (keys.steer) await page.keyboard.up(STEER_KEYS[keys.steer])
    if (keys.brake) await page.keyboard.up('ArrowDown')
  }
}

async function recordTail(context, page, options, errors) {
  if (!options.frames) return { stop: async () => [] }
  const frames = []
  const session = await context.newCDPSession(page)
  session.on('Page.screencastFrame', frame => {
    void session.send('Page.screencastFrameAck', { sessionId: frame.sessionId })
      .catch(error => errors.push(`Frame acknowledgement: ${error.message}`))
    if (!Number.isFinite(frame.metadata.timestamp)) return
    frames.push({ timestamp: frame.metadata.timestamp, data: frame.data })
    if (frames.length > options.frames) frames.shift()
  })
  await session.send('Page.startScreencast', {
    format: 'jpeg', quality: 94, maxWidth: options.viewport.width, maxHeight: options.viewport.height,
    everyNthFrame: 1,
  })
  return {
    stop: async () => {
      await session.send('Page.stopScreencast')
      if (!frames.length) throw new Error('No compositor frames were recorded')
      const results = []
      for (const [index, frame] of frames.entries()) {
        const filename = `frame-${String(index).padStart(FRAME_FILENAME_DIGITS, '0')}.jpg`
        await writeFile(join(options.output, filename), Buffer.from(frame.data, 'base64'))
        results.push({ filename, timestamp: frame.timestamp })
      }
      return results
    },
  }
}

async function finishPreview(page, options, path, target, stats) {
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
  const state = await page.evaluate(SNAPSHOT)
  const race = state.race
  const player = race?.player
  if (!race?.paused || !targetReached(race, path, target) || !player) throw new Error('Paused preview missed the target')
  const position = Number(await page.locator('[data-race-position] .race-number-main').textContent())
  if (!Number.isInteger(position) || position < 1 || position > race.vehicleCount) throw new Error('Missing race position')
  await page.screenshot({ path: join(options.output, 'final.png') })
  const performance = options.workers > 1 ? null : await page.evaluate(() => window.__trackForgeRacePerformance.report())
  return {
    result: {
      elapsed: race.elapsed, pathIndex: player.pathIndex, x: player.x, y: player.y,
      lap: player.lap, grid: race.setup.gridPositions, position, ...stats, targetReached: true,
    },
    performance: performance?.status === 'complete' ? performance : null,
  }
}

async function capturePreview(context, page, options, errors) {
  const prepared = await beginPreviewRace(page, options)
  const scenario = scenarioFor(options, prepared)
  assertMatchedScenario(scenario, options.baseline)
  const target = targetFor(options, prepared.path)
  await prepared.setup.getByRole('button', { name: 'Start Race', exact: true }).click()
  await expect(page.locator('[data-screen="race"]')).toBeVisible({ timeout: RACE_LOAD_TIMEOUT_MS })
  await expect(page.locator('#ui-root')).toHaveAttribute('data-graphics-quality', options.quality)
  const race = (await page.evaluate(SNAPSHOT)).race
  expect(race).toMatchObject({ setup: { car: 'blue', mode: 'normal', difficulty: 'normal', lighting: options.lighting }, vehicleCount: GRID_CAR_COUNT })
  expect(race.setup.weather ?? 'clear').toBe(options.weather)
  if (options.baseline) expect(race.setup.gridPositions).toEqual(options.baseline.result.grid)
  const tail = await recordTail(context, page, options, errors)
  const stats = await drivePreview(page, prepared.path, target)
  const frames = await tail.stop()
  const finished = await finishPreview(page, options, prepared.path, target, stats)
  if (errors.length) throw new Error(errors.join('\n'))
  return { schemaVersion: 1, scenario, ...finished, frames, errors }
}

async function prepareEditorRace(page, name, target) {
  // Resolve the saved editor course before it starts advancing in live frames.
  const path = await previewGeometry(page, name)
  return async () => {
    const { race, stats } = await driveEditorRace(page, path, target)
    const { phase, elapsed, player } = race
    return { phase, elapsed, pathIndex: player.pathIndex, surface: player.surface, targetReached: true, ...stats }
  }
}

async function driveEditorRace(page, path, target) {
  const stats = await drivePreview(page, path, target)
  const { race } = await page.evaluate(SNAPSHOT)
  if (!race?.paused || !targetReached(race, path, target)) throw new Error('Paused editor race missed the preview target')
  return { race, stats }
}

// Chromium can stop acknowledging native touch events under GPU pressure.
// Bound that case even when no Playwright locator timeout is running.
async function previewEditor(page, options, errors) {
  const timeout = options.software ? SOFTWARE_EDITOR_TIMEOUT_MS : EDITOR_TIMEOUT_MS
  let timer
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error('Editor preview timed out. Inspect the last saved stage.')), timeout)
  })
  try {
    const result = await Promise.race([captureEditor(page, options, prepareEditorRace, driveEditorRace), deadline])
    if (errors.length) throw new Error(errors.join('\n'))
    return result
  } catch (error) {
    if (!page.isClosed()) {
      const path = join(options.output, 'failure.png')
      await page.screenshot({ path, timeout: FAILURE_SCREENSHOT_TIMEOUT_MS }).catch(reason =>
        console.warn(`Could not save ${path}: ${reason.message}`))
    }
    throw error
  } finally {
    clearTimeout(timer)
  }
}

/** One fresh, local-only race, using ordinary keyboard controls and the real
 * renderer. No physics-time advancement, account writes or app hooks added. */
export async function captureRace(browser, options) {
  const context = await browser.newContext({ viewport: options.viewport, isMobile: options.input === 'touch', hasTouch: options.input === 'touch', deviceScaleFactor: 1, serviceWorkers: 'block' })
  try {
    await installPreviewEnvironment(context, options)
    const page = await context.newPage()
    page.setDefaultTimeout(RACE_LOAD_TIMEOUT_MS)
    const errors = captureErrors(page)
    return options.editor ? await previewEditor(page, options, errors) : await capturePreview(context, page, options, errors)
  } finally {
    await context.close()
  }
}
