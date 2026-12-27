import { expect, test } from '@playwright/test'
import { OWNED_TRACK_NAME, seedOwnedTrack } from './owned-track.mjs'

// Real Web Audio and lifecycle behavior do not require high-DPI rendering.
test.use({ deviceScaleFactor: 1 })

const menuTrack = /\/main-menu(?:-[^/]+)?\.mp3$/
const raceTrack = /\/cityscape-race(?:-[^/]+)?\.mp3$/

async function observeMusic(page) {
  await page.addInitScript(() => {
    const encoded = new WeakMap()
    const decoded = new WeakMap()
    const sources = []
    const samples = new Set()
    const effects = new Set()
    let htmlPlays = 0
    const fetchAsset = window.fetch
    window.fetch = async (...args) => {
      const response = await fetchAsset(...args)
      if (!/\.(?:mp3|wav)$/.test(new URL(response.url).pathname)) return response
      const read = response.arrayBuffer.bind(response)
      response.arrayBuffer = async () => {
        const bytes = await read()
        encoded.set(bytes, new URL(response.url).pathname)
        return bytes
      }
      return response
    }
    const decode = AudioContext.prototype.decodeAudioData
    AudioContext.prototype.decodeAudioData = async function (bytes, ...args) {
      const src = encoded.get(bytes)
      const buffer = await decode.call(this, bytes, ...args)
      if (src) decoded.set(buffer, src)
      if (src?.endsWith('.wav')) samples.add(src)
      return buffer
    }
    const start = AudioBufferSourceNode.prototype.start
    AudioBufferSourceNode.prototype.start = function (when = 0, offset = 0, ...args) {
      const src = decoded.get(this.buffer)
      const result = start.call(this, when, offset, ...args)
      if (src?.endsWith('.wav')) effects.add(src)
      else if (src) {
        sources.push({ node: this, src, offset, at: Math.max(when, this.context.currentTime), end: Infinity })
      }
      return result
    }
    const stop = AudioBufferSourceNode.prototype.stop
    AudioBufferSourceNode.prototype.stop = function (when = 0) {
      const result = stop.call(this, when)
      const source = sources.findLast(entry => entry.node === this)
      if (source) source.end = Math.max(when, this.context.currentTime)
      return result
    }
    const play = HTMLMediaElement.prototype.play
    HTMLMediaElement.prototype.play = function () {
      htmlPlays++
      return play.call(this)
    }
    window.trackForgeMusicSnapshot = () => {
      const started = sources.filter(source => source.at <= source.node.context.currentTime)
      const last = started.at(-1)
      const active = started.filter(source => source.end > source.node.context.currentTime)
      const selected = active.at(-1) ?? last
      return selected && {
        src: selected.src,
        time: selected.offset + Math.max(0, Math.min(selected.end, selected.node.context.currentTime) - selected.at),
        paused: !active.length,
        plays: started.length,
        playing: [...new Set(active.map(source => source.src))],
        htmlPlays,
        decodedSamples: samples.size,
        decodedEngines: [...samples].filter(path => path.includes('/engine-')),
        effects: [...effects],
      }
    }
  })

  return () => page.evaluate(() => window.trackForgeMusicSnapshot())
}

test('onboarding persists identity and bundled music survives race, pause and foreground', async ({ page }) => {
  const music = await observeMusic(page)
  await seedOwnedTrack(page)
  await page.goto('/')
  // Circuit textures are prepared before the start button can unlock audio.
  await page.locator('#title-screen[data-state="ready"]').waitFor()
  const start = page.getByRole('button', { name: /^tap to start$/i })
  await expect(start).toBeVisible()
  expect(await music()).toBeUndefined()
  await start.click()
  const naming = page.getByRole('dialog', { name: 'Choose your player name' })
  await expect(naming).toBeVisible()
  await expect(naming.getByRole('button', { name: 'Close' })).toHaveCount(0)
  await naming.getByRole('textbox', { name: 'PLAYER NAME' }).fill('CurveMaker')
  await naming.getByRole('button', { name: "LET'S RACE", exact: true }).click()
  await expect(naming).toHaveCount(0)
  const identity = await page.evaluate(() => ({
    name: localStorage.getItem('trackforge-player-name-v1'),
    id: localStorage.getItem('trackforge-creator-id-v1'),
  }))
  expect(identity.name).toBe('CurveMaker')
  expect(identity.id).toMatch(/^[a-zA-Z0-9_-]{8,64}$/)
  await expect.poll(music).toMatchObject({ src: expect.stringMatching(menuTrack), paused: false, htmlPlays: 0 })
  await page.getByRole('button', { name: 'OPTIONS' }).tap()
  await expect.poll(async () => (await music())?.time).toBeGreaterThan(0)

  const options = page.getByRole('dialog', { name: 'Options' })
  await options.getByRole('tab', { name: 'AUDIO' }).tap()
  const soundtrack = options.getByRole('slider', { name: 'Music', exact: true })
  const effects = options.getByRole('slider', { name: 'Sound Effects', exact: true })
  await soundtrack.press('Home')
  await expect.poll(music).toMatchObject({ paused: true })
  await expect(effects).toHaveValue('100')
  // Independent slider commits and persistence across repository instances
  // are verified by component/storage tests. Exercise the real audio graph here.
  await soundtrack.press('End')
  await expect.poll(music).toMatchObject({ paused: false })
  await options.getByRole('button', { name: 'DONE' }).tap()
  await page.getByRole('button', { name: 'Race', exact: true }).tap()
  await page.getByRole('button', { name: `Race ${OWNED_TRACK_NAME}`, exact: true }).tap()
  await expect.poll(music).toMatchObject({ src: expect.stringMatching(menuTrack), paused: false })
  await page.getByRole('button', { name: 'Start Race', exact: true }).tap()
  await expect.poll(music).toMatchObject({ src: expect.stringMatching(raceTrack), paused: false })
  await expect.poll(async () => (await music())?.time).toBeGreaterThan(0)

  await expect.poll(music).toMatchObject({
    decodedSamples: 20,
    decodedEngines: expect.arrayContaining([
      expect.stringMatching(/\/engine-blue(?:-[^/]+)?\.wav$/),
      expect.stringMatching(/\/engine-red(?:-[^/]+)?\.wav$/),
      expect.stringMatching(/\/engine-green(?:-[^/]+)?\.wav$/),
      expect.stringMatching(/\/engine-yellow(?:-[^/]+)?\.wav$/),
    ]),
    effects: expect.arrayContaining([expect.stringMatching(/\/switch(?:-[^/]+)?\.wav$/)]),
  })

  const pause = page.getByRole('dialog', { name: 'Race paused' })
  await test.step('Manual race pause keeps the same music playing', async () => {
    const { plays } = await music()
    await page.locator('[data-action="pause"]').tap()
    await expect(pause).toBeVisible()
    const pausedMusic = await music()
    await expect.poll(async () => (await music())?.time).toBeGreaterThan(pausedMusic.time)
    await expect.poll(music).toMatchObject({ src: expect.stringMatching(raceTrack), paused: false, plays })
    await pause.getByRole('button', { name: 'RESUME', exact: true }).tap()
    await expect(pause).toHaveCount(0)
  })

  await test.step('Background pauses the race; foreground restores audio only', async () => {
    await page.evaluate(() => window.dispatchEvent(new Event('trackforge:pause')))
    await expect(pause).toBeVisible()
    await expect.poll(music).toMatchObject({ paused: true })
    const pausedAt = (await music()).time
    await page.evaluate(() => window.dispatchEvent(new Event('trackforge:resume')))
    await expect.poll(music).toMatchObject({ src: expect.stringMatching(raceTrack), paused: false })
    await expect.poll(async () => (await music())?.time).toBeGreaterThan(pausedAt)
    // Returning to the foreground deliberately leaves the race paused.
    await expect(pause).toBeVisible()
  })
  await pause.getByRole('button', { name: 'ABANDON RACE', exact: true }).tap()
  await expect(page.getByRole('dialog', { name: 'RACE ABANDONED' })).toBeVisible()
  await page.locator('[data-action="result-options"]').tap()
  await page.locator('[data-action="change-track"]').tap()
  await page.locator('.track-library-modal .modal-close').tap()
  await expect.poll(async () => (await music())?.playing).toEqual([expect.stringMatching(menuTrack)])
})

