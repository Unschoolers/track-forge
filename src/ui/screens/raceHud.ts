import { drivingTools, type DrivingAudio } from '../party/drivingTools'
import type { AppSnapshot } from '@/application/appState'
import type { RaceControlsPort } from '@/application/ports/input'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import type { Unsubscribe } from '@/application/eventBus'
import { canRequestManualRecovery } from '@/application/race/manualRecoveryAvailability'
import { element } from '@/ui/dom'
import { createRaceHudHeader } from './raceHudHeader'
import { createRaceHudCountdown, createRaceHudCheckpoint, createRaceHudFeedback } from './raceHudCues'
import { createRaceHudControls, bindRaceHudControls, updateRaceHudControlAvailability, updateRaceHudBoost } from './raceHudControls'
import { watchRaceLayout } from './touchControlLayout'
import { createRaceHudFps } from './raceHudFps'
import { setDisabledIfChanged } from './raceHudDom'
import { raceLoadProgress } from '@/presentation/raceLoadProgress'
import { racePedalMode } from '@/application/race/pedalMode'

const NO_PEERS = [] as const

export interface RaceHudMount {
  readonly element: HTMLElement
  destroy(): void
}

interface RaceHudActions {
  readonly audio?: DrivingAudio
  readonly header?: typeof createRaceHudHeader
  readonly pause: () => void
  readonly edit?: () => void
}

function createRaceHudView(state: AppSnapshot, raceSession: RaceSessionPort, controls: RaceControlsPort, actions: RaceHudActions) {
  const screen = element('section', 'screen race-screen')
  screen.dataset.screen = 'race'
  const header = (actions.header ?? createRaceHudHeader)(raceSession, actions.pause, actions.edit)
  const countdown = createRaceHudCountdown(state)
  const feedback = createRaceHudFeedback()
  const recoverPlayer = (): void => {
    if (!canRequestManualRecovery(raceSession.snapshot())) return
    controls.reset()
    input.update()
    raceSession.resetPlayer()
  }
  const pedalMode = racePedalMode(state.preferences.pedalMode, raceSession.snapshot().setup?.party?.state.mode)
  const preferences = pedalMode === state.preferences.pedalMode ? state.preferences : { ...state.preferences, pedalMode }
  const controlView = createRaceHudControls(preferences, recoverPlayer)
  if (state.arcade || raceSession.snapshot().setup?.party) controlView.recover.hidden = true
  const checkpoint = createRaceHudCheckpoint(() => {
    if (raceSession.snapshot().state?.missedCheckpoint) recoverPlayer()
  }, Boolean(state.arcade))
  header.element.append(feedback.banner)
  screen.append(header.element, feedback.slide, countdown.element,
    checkpoint.element, checkpoint.announcement, controlView.element)
  const input = bindRaceHudControls(controlView, controls, () => state.preferences.steeringSensitivity)
  const fps = createRaceHudFps(header.fps, () => state.preferences.showFps === true)
  return { screen, header, countdown, feedback, controlView, checkpoint, input, fps, preferences }
}

export function createRaceHud(
  state: AppSnapshot,
  raceSession: RaceSessionPort,
  controls: RaceControlsPort,
  actions: RaceHudActions,
): RaceHudMount {
  const { screen, header, countdown, feedback, controlView, checkpoint, input, fps, preferences } = createRaceHudView(state, raceSession, controls, actions)
  const tools = actions.audio && drivingTools(raceSession, screen, () => controls.reset(), actions.audio)
  if (tools) header.element.append(tools.dock)
  const onBlur = (): void => { controls.reset(); input.update() }
  const onVisibility = (): void => {
    if (document.hidden) onBlur()
    update(raceSession.snapshot())
  }
  window.addEventListener('blur', onBlur)
  document.addEventListener('visibilitychange', onVisibility)

  let lastRunId = raceSession.snapshot().runId
  const progress = raceLoadProgress(raceSession)
  let previousPaused: boolean | undefined
  let previousPhase: RaceSessionSnapshot['telemetry']['phase'] | undefined
  function updateLayout(snapshot: RaceSessionSnapshot) {
    tools?.update(snapshot)
    const showPeers = snapshot.setup?.mode === 'nearby' && snapshot.setup.party?.state.mode !== 'hide'
    header.minimap.update(snapshot, showPeers ? raceSession.nearbyGhosts?.() ?? NO_PEERS : NO_PEERS)
  }
  const update = (snapshot: RaceSessionSnapshot): void => {
    if (snapshot.runId !== lastRunId) {
      lastRunId = snapshot.runId
      feedback.reset()
    }
    const paused = snapshot.state?.paused ?? false
    const phase = snapshot.telemetry.phase
    fps.update(phase, paused)
    if ((previousPaused !== undefined && paused !== previousPaused) ||
      (previousPhase !== undefined && phase !== previousPhase && (phase === 'finished' || previousPhase === 'finished'))) controls.reset()
    previousPaused = paused
    previousPhase = phase
    updateRaceHudControlAvailability(controlView, preferences, snapshot)
    input.update()
    setDisabledIfChanged(controlView.recover, !canRequestManualRecovery(snapshot))
    checkpoint.update(snapshot)
    const player = snapshot.state?.vehicles.find(vehicle => vehicle.player)
    updateLayout(snapshot)
    updateRaceHudBoost(controlView, snapshot, player)
    feedback.updateDriftCue(snapshot, player)
    feedback.updateAnnouncement(snapshot, performance.now(), !checkpoint.element.hidden)
    header.renderRacePosition(snapshot)
    header.renderRaceTiming(snapshot)
    countdown.update(snapshot, progress.current)
  }
  const stopProgress = progress.subscribe(() => countdown.update(raceSession.snapshot(), progress.current))
  update(raceSession.snapshot())
  const stopLayout = watchRaceLayout(controlView, preferences, header.minimap.element)
  let unsubscribe: Unsubscribe | undefined = raceSession.subscribe(update)

  return {
    element: screen,
    destroy() {
      stopLayout?.()
      stopProgress()
      unsubscribe?.()
      unsubscribe = undefined
      tools?.destroy()
      fps.destroy()
      input.destroy()
      window.removeEventListener('blur', onBlur)
      document.removeEventListener('visibilitychange', onVisibility)
      controls.reset()
    },
  }
}
