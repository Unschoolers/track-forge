import type { PartyRound } from '@/application/party/partyRound'
import type { FeedbackPort } from '@/application/ports/feedback'
import type { RaceSessionPort, RaceSessionSnapshot } from '@/application/race/raceSession'
import { element, createUiSurface } from '../dom'
import { createHideMinimap } from '../components/raceMinimap'
import { createHudChrome } from '../screens/raceHudHeader'
import { createPartyFuse } from './partyFuse'
import { setTextIfChanged } from '../screens/raceHudDom'

function role(round: PartyRound) {
  if (round.spectating) return 'WATCH'
  if (round.state.mode === 'potato') return round.state.carrier === round.local ? 'PASS IT!' : 'ESCAPE'
  if (round.waiting) return 'WAIT'
  if (round.seeker) return 'SEEK'
  return round.parked ? 'PARKED' : 'HIDE'
}

function clock(seconds: number) {
  const minutes = 60, digits = 2
  return `${Math.floor(Math.ceil(seconds) / minutes)}:${String(Math.ceil(seconds) % minutes).padStart(digits, '0')}`
}

export function createPartyHeader(feedback: FeedbackPort, session: Pick<RaceSessionPort, 'snapshot'>, pauseRace: () => void) {
  const initial = session.snapshot().setup?.party
  const arenaMap = initial?.state.mode === 'hide' ? createHideMinimap(initial.layout.bounds) : undefined
  const { hud, fps, pause, minimap } = createHudChrome(session, pauseRace, arenaMap)
  const position = createUiSurface('div', 'hud-card race-position party-position', 'live')
  const timing = createUiSurface('div', 'hud-card race-timing', 'live')
  const objective = element('span', 'label')
  const points = element('strong', 'race-position-value')
  const rank = element('div', 'race-rank')
  const phase = element('span', 'label')
  const time = element('strong', 'race-clock')
  const notice = element('strong', 'party-notice')
  notice.setAttribute('role', 'status')
  rank.append(objective, points)
  position.append(rank)
  timing.append(phase, time)
  hud.append(position, timing, pause, minimap.element, fps, notice)
  const potato = initial?.state.mode === 'potato'
  const updateFuse = potato ? createPartyFuse(hud, feedback) : undefined
  let previous = 0, until = 0
  function update(snapshot: RaceSessionSnapshot) {
    const round = snapshot.setup?.party
    if (!round) return
    const s = round.state
    const delta = round.points - previous
    if (delta) {
      previous = round.points
      until = snapshot.telemetry.elapsed + 1
      notice.textContent = `${delta > 0 ? '+' : ''}${delta} pts`
    }
    notice.hidden = until <= snapshot.telemetry.elapsed
    setTextIfChanged(objective, role(round))
    setTextIfChanged(points, `${round.points} pts`)
    const hiding = s.slots.length - s.seekers.length
    const label = s.phase === 'hiding' ? 'HEAD START' : `${hiding} HIDDEN`
    setTextIfChanged(phase, potato ? 'MATCH' : label)
    updateFuse?.(round)
    setTextIfChanged(time, clock(s.remaining))
  }
  return { element: hud, fps, minimap, renderRacePosition: () => undefined, renderRaceTiming: update }
}
