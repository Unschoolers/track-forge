import { GAME_NAME } from './domain/gameBrand'
import { applySessionTitleArtwork, renderTitleCircuit } from './ui/components/titlePresentation'
import { attachMenuGlass } from './ui/menu/menuGlass'
import { attachGlassTouch } from './ui/menu/glassTouch'
import { runStartupCloudSync } from './application/progression/startupCloudSync'
import { attachTitleReveal } from './ui/components/titleReveal'
import { TRACK_LIBRARY_RECOVERY_SESSION_KEY, TrackRecoveryRequiredError } from './infrastructure/storage/trackLibraryRecovery'

const title = document.querySelector<HTMLElement>('#title-screen')
const app = document.querySelector<HTMLElement>('#app')
const loadingStatus = document.querySelector<HTMLElement>('#title-status')
const start = document.querySelector<HTMLButtonElement>('#title-start')
const progress = document.querySelector<HTMLProgressElement>('#title-progress')
const artwork = document.querySelector<HTMLImageElement>('#title-artwork')
const circuit = document.querySelector<HTMLElement>('#title-circuit')
if (!title || !app || !loadingStatus || !start || !progress || !artwork || !circuit) {
  throw new Error('Track Forge requires its title screen and app mount point')
}

// Only the selected image is requested, independently of gameplay randomness.
artwork.src = applySessionTitleArtwork(app)

let enterGame: (() => void) | undefined
let disposeGlass: () => void = () => undefined
let disposeReveal: () => void = () => undefined
const disposeTouch = attachGlassTouch(title)

let entered = false
const startGame = (): void => {
  if (entered) return
  if (!enterGame) {
    window.location.reload()
    return
  }

  entered = true
  disposeReveal()
  title.inert = true
  title.classList.add('title-screen--leaving')
  app.inert = false
  app.querySelector<HTMLElement>('[data-action="race"]')?.focus({ preventScroll: true })

  const transitions = title.getAnimations().map((animation) => animation.finished)
  void Promise.allSettled(transitions).then(() => {
    disposeGlass()
    disposeTouch()
    title.remove()
  })
  enterGame()
  window.removeEventListener('trackforge:notification-open', startFromNotification)
}
const startFromNotification = (): void => {
  if (enterGame && title.dataset.state === 'ready') startGame()
}
start.addEventListener('click', startGame, { once: true })
window.addEventListener('trackforge:notification-open', startFromNotification)

const showRetry = () => {
  disposeReveal()
  disposeGlass()
  disposeGlass = () => undefined
  title.dataset.reveal = 'complete'
  title.dataset.state = 'error'
  loadingStatus.textContent = `${GAME_NAME} couldn’t load.`
  progress.hidden = true
  start.textContent = 'Try again'
  start.hidden = false
  start.focus({ preventScroll: true })
}

const showTrackRecovery = (error: TrackRecoveryRequiredError) => {
  disposeReveal()
  disposeGlass()
  disposeGlass = () => undefined
  title.dataset.reveal = 'complete'
  title.dataset.state = 'error'
  loadingStatus.hidden = false
  loadingStatus.textContent = `${error.rows.length} saved track record(s) could not be read. The original records are preserved. Export a diagnostic backup, or continue with readable tracks. Damaged records will remain protected.`
  progress.hidden = true
  start.hidden = true
  const actions = document.createElement('div')
  actions.className = 'title-screen__recovery-actions'
  const exportButton = document.createElement('button')
  exportButton.className = start.className
  exportButton.type = 'button'
  exportButton.textContent = 'Export diagnostic backup'
  exportButton.addEventListener('click', async () => {
    exportButton.disabled = true
    loadingStatus.textContent = 'Preparing diagnostic backup…'
    try {
      const { saveJsonFile } = await import('./infrastructure/export/trackExport')
      const saved = await saveJsonFile({
        filename: 'trackforge-undecodable-tracks.json',
        content: error.backupRepresentation(),
      })
      loadingStatus.textContent = saved
        ? 'Diagnostic backup exported. Original records remain preserved.'
        : 'Could not export the diagnostic backup. Original records remain preserved; you can retry.'
    } catch (exportError) {
      console.error('Could not export track recovery diagnostics.', exportError instanceof Error ? exportError.name : 'storage_error')
      loadingStatus.textContent = 'Could not export the diagnostic backup. Original records remain preserved; you can retry.'
    } finally {
      exportButton.disabled = false
    }
  })
  const continueButton = document.createElement('button')
  continueButton.className = start.className
  continueButton.type = 'button'
  continueButton.textContent = 'Continue with readable tracks'
  continueButton.addEventListener('click', () => {
    sessionStorage.setItem(TRACK_LIBRARY_RECOVERY_SESSION_KEY, '1')
    window.location.reload()
  })
  actions.append(exportButton, continueButton)
  title.querySelector('.title-screen__recovery-actions')?.remove()
  title.querySelector('.title-screen__action')?.append(actions)
  continueButton.focus({ preventScroll: true })
}

// The startup art stays available even if the game bundle cannot load.
const STARTUP_TIMEOUT_MS = 30_000
const PROGRESS = { artworkStep: 10, renderer: 40, account: 45, localCircuit: 50, syncedCircuit: 75, home: 95, ready: 100 }
function phaseProgress(from: number, to: number, fraction: number) {
  return from + (to - from) * fraction
}
let timeout = window.setTimeout(showRetry, STARTUP_TIMEOUT_MS)
const report = (percent: number, phase: string) => {
  if (title.dataset.state !== 'loading') return
  const value = Math.max(Number(progress.value), Math.min(PROGRESS.ready, Math.floor(percent)))
  progress.value = value
  loadingStatus.textContent = `${phase} · ${value}%`
  window.clearTimeout(timeout)
  timeout = window.setTimeout(showRetry, STARTUP_TIMEOUT_MS)
}
report(0, `Loading ${GAME_NAME}`)
try {
  const [{ loadEnvironmentBitmapArt }, { loadSceneryBitmapArt }, { loadVehicleBitmapArt }] = await Promise.all([
    import('./presentation/environments/meadowBitmapArt'),
    import('./presentation/environments/sceneryBitmapArt'),
    import('./presentation/vehicleBitmapArt'),
  ])
  const { finishStartupArtwork } = await import('./startupArtworkGate')
  let loadedArtwork = 0
  const artworkReady = Promise.all([loadEnvironmentBitmapArt(), loadSceneryBitmapArt(), loadVehicleBitmapArt()].map(async task => {
    await task
    report(++loadedArtwork * PROGRESS.artworkStep, 'Loading artwork')
  }))
  void artworkReady.then(
    () => finishStartupArtwork({ ok: true }),
    error => finishStartupArtwork({ ok: false, error }),
  )
  const [game] = await Promise.all([import('./main'), artworkReady])
  report(PROGRESS.renderer, 'Starting renderer')
  await game.gameReady
  if (title.dataset.state !== 'loading') throw new Error('Startup exceeded its progress deadline')
  const syncCloud = game.hasStartupCloudSync()
  if (syncCloud) {
    report(PROGRESS.account, 'Connecting account')
    const outcome = await runStartupCloudSync(game.syncStartupCloud, (fraction, phase) => report(phaseProgress(PROGRESS.account, PROGRESS.syncedCircuit, fraction), phase))
    if (outcome !== 'complete') report(PROGRESS.syncedCircuit, 'Account connection deferred')
  }
  title.dataset.graphicsQuality = game.startupGraphicsQuality
  disposeGlass = attachMenuGlass(title, title)
  disposeReveal = attachTitleReveal(title)
  const circuitStart = syncCloud ? PROGRESS.syncedCircuit : PROGRESS.localCircuit
  await game.prepareStartupRace(
    fraction => report(phaseProgress(circuitStart, PROGRESS.home, fraction), 'Preparing circuit textures'),
    (name, path) => renderTitleCircuit(circuit, name, path),
  )
  report(PROGRESS.home, 'Preparing Home')
  await game.prepareStartupHomeRacer()
  report(PROGRESS.ready, 'Preparing Home')
  if (title.dataset.state !== 'loading') throw new Error('Startup exceeded its progress deadline')
  enterGame = game.enterGame
  title.dataset.state = 'ready'
  loadingStatus.hidden = true
  progress.hidden = true
  start.textContent = 'Tap to start'
  start.hidden = false
  start.focus({ preventScroll: true, focusVisible: false })
  void game.hasStartupNotificationTap().then(pending => {
    if (pending) startFromNotification()
  })
} catch (error) {
  if (error instanceof TrackRecoveryRequiredError) {
    console.warn('Track library recovery is available.', { undecodableTrackCount: error.rows.length })
    showTrackRecovery(error)
  } else {
    console.error('Track Forge startup failed', error)
    showRetry()
  }
} finally {
  window.clearTimeout(timeout)
}
