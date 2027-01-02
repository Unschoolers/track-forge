import type { NearbyRace } from '@/application/multiplayer/nearbyRace'
import { HORN_COOLDOWN_MS } from '@/application/multiplayer/nearbyParty'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { outlineIcon } from '../components/outlineIcon'
import { button, element } from '../dom'
import { raceActionButton, setDisabledIfChanged, setHiddenIfChanged, setTextIfChanged } from '../screens/raceHudDom'
import { paintIcon, paintPanel } from './paintPanel'

const HORN_PATH = 'M3 9h4l9-5v16l-9-5H3z M7 9v6 M19 9q3 3 0 6 M21 6q5 6 0 12'
const HEARING_RADIUS = 850
const MIN_VOLUME = .18

export interface DrivingAudio {
  feedback: FeedbackPort
  nearby?: NearbyRace | undefined
}

function hornControl(session: RaceSessionPort, audio: DrivingAudio) {
  const room = session.snapshot().setup?.mode === 'nearby' ? audio.nearby : undefined
  let next = 0
  function sound(slot?: number) {
    const car = session.snapshot().state?.vehicles[0]
    const peer = room && slot !== undefined && slot !== room.localSlot() ? room.partyPose(slot) : undefined
    const range = peer && car ? Math.hypot(car.x - peer.x, car.y - peer.y) : 0
    audio.feedback.handle({ type: 'horn', volume: Math.max(MIN_VOLUME, 1 - range / HEARING_RADIUS) })
  }
  function activate() {
    const now = performance.now()
    if (now < next || horn.disabled) return
    if (room && !room.party.sendHorn()) return
    if (!room) sound()
    next = now + HORN_COOLDOWN_MS
    horn.disabled = true
  }
  const horn = raceActionButton('', 'honk', activate, 'icon-button race-pause drive-horn')
  horn.setAttribute('aria-label', 'Honk')
  horn.title = 'Honk'
  horn.append(outlineIcon([HORN_PATH], '1.9'))
  const unsubscribe = room?.party?.onHorn(sound)
  return {
    horn, unsubscribe,
    update: (running: boolean) => setDisabledIfChanged(horn, !running || performance.now() < next),
  }
}

export function drivingTools(session: RaceSessionPort, screen: HTMLElement, reset: () => void, audio: DrivingAudio) {
  const dock = element('div', 'drive-tools')
  const horn = hornControl(session, audio)
  const setup = session.snapshot().setup
  const round = setup?.party
  let panel: HTMLElement | undefined
  function close() {
    if (!round) return
    round.painting = false
    if (panel) panel.hidden = true
    delete screen.dataset.painting
    reset()
  }
  function togglePaint() {
    if (!round?.canPaint || !setup) return
    if (round.painting) return close()
    if (!panel) {
      panel = paintPanel(round, setup.car, close)
      dock.parentElement?.append(panel)
    }
    reset()
    round.painting = true
    round.parked = true
    panel.hidden = false
    screen.dataset.painting = ''
  }
  const brush = button('', 'open-paint', togglePaint, 'icon-button race-pause')
  brush.setAttribute('aria-label', 'Paint car')
  brush.append(paintIcon())
  const park = button('Park', 'park-car', () => {
    if (!round?.canPaint) return
    reset()
    round.parked = !round.parked
  }, 'button drive-park')
  dock.append(horn.horn)
  if (round?.state.mode === 'hide') dock.append(brush, park)
  function update(snapshot: RaceSessionSnapshot) {
    const running = snapshot.telemetry.phase === 'running' && !snapshot.state?.paused
    horn.update(running && !round?.waiting && !round?.spectating)
    if (!round) return
    const available = running && round.canPaint
    if (round.painting && !available) close()
    setHiddenIfChanged(brush, !available)
    setHiddenIfChanged(park, !available)
    setTextIfChanged(park, round.parked ? 'Drive' : 'Park')
  }
  function destroy() {
    if (round?.painting) close()
    horn.unsubscribe?.()
  }
  return { dock, update, destroy }
}
